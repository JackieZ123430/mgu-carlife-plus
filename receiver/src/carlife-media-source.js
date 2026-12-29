'use strict';

const menuKey = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const playerKey = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const normalize = s => typeof s === 'string' ? s.toLowerCase().replace(/[\s_-]/g, '') : '';
const selectable = row => row && row.enabled === true && /^[1-9]\d{0,18}$/.test(String(row.id));
const isCarLife = source => !!source && ['百度carlife音乐','carlifemusic','baiducarlifemusic']
    .includes(normalize(source.name));
// DevicePresentation returns either names or native-menu-config.json enums.
const has = (values, name, id) => Array.isArray(values) && (values.includes(name) || values.includes(id));

function frontAvailable(menu, devices) {
    return menu && ['FRONT', 0].includes(menu.sink) && Array.isArray(menu.menuEntries) &&
        Array.isArray(devices) && !devices.some(d => !d || has(d.active,'CARPLAY',2) ||
            has(d.active,'ANDROID_AUTO',3) || has(d.active,'MIRACAST',40) ||
            (d.present !== false && has(d.connectedTechnologies,'USB',4) && has(d.active,'CARLIFE',50)));
}

function target(menu, devices, manual) {
    if (!frontAvailable(menu, devices)) return;
    const connected = devices.filter(d => d.present !== false && has(d.connectedTechnologies,'BT',1) &&
        (has(d.active,'BT_AUDIO',5) || has(d.configured,'BT_AUDIO',5)));
    if (connected.length !== 1) return;
    const phone = connected[0];
    let rows = menu.menuEntries.filter(row => selectable(row) && ['BLUETOOTH',14].includes(row.iconKind));
    // A phone icon alone can be a Wi-Fi-only device. Require a real BT_AUDIO
    // role and an unambiguous name even when the driver requested a switch.
    if (!rows.length && normalize(phone.friendlyName)) {
        rows = menu.menuEntries.filter(row => selectable(row) && ['SMARTPHONE',13].includes(row.iconKind) &&
            normalize(row.name) === normalize(phone.friendlyName));
    }
    if (rows.length !== 1) return;
    const entry = rows[0];
    if (!manual && (!normalize(phone.friendlyName) ||
        normalize(phone.friendlyName) !== normalize(entry.name))) return;
    return {phone, entry};
}

async function playerState(proxy, instance, phone) {
    try {
        const player = await proxy(playerKey, instance);
        const [state, info] = await Promise.all([player.getValue('playerState', 900), player.getValue('deviceInfo', 900)]);
        if (!info || !((info.deviceId && info.deviceId === phone.uniqueID) ||
            (normalize(info.name) && normalize(info.name) === normalize(phone.friendlyName)))) return;
        if (['PLAYER_STATE_PLAY', 1].includes(state)) return 'play';
        if (['PLAYER_STATE_PAUSE', 3].includes(state)) return 'pause';
    } catch (_) { return; }
}

function unavailable() {
    const error = Error('CARLIFE_BT_SOURCE_UNAVAILABLE');
    error.userMessage = '请在原车媒体菜单中选择已连接手机的蓝牙音频';
    throw error;
}

function create({proxy, devices, current, peer, log, now = Date.now}) {
    // A delayed first play may miss the initial AVRCP discovery window.
    const late = session => now() - session.since >= 45000;
    function finishSelection(session) {
        session.sourceDone = true;
        session.sourceRetry = null;
    }
    function playbackGuard(session) {
        const transport = session.transport;
        return transport && transport.playbackGuard && transport.playbackGuard();
    }
    async function confirmMusicSource(session) {
        const started = now();
        const valid = () => current() === session && session.preselected && !session.paused &&
            !session.nativeMusic && !session.manualPending && !session.switchingSource &&
            now() - started <= 2400;
        const hmi = await proxy(menuKey, 'HMI_CID');
        let selected;
        for (let i = 0; i < 2; ++i) {
            if (!valid()) return;
            const [menu, list] = await Promise.all([hmi.getValue('menu', 1000), devices()]);
            if (!valid() || !frontAvailable(menu, list) || menu.selectedEntryId == null) return;
            const id = String(menu.selectedEntryId);
            const entries = menu.menuEntries.filter(row => row && String(row.id) === id);
            if (entries.length !== 1 || !isCarLife(entries[0]) || entries[0].enabled === false ||
                (i && selected !== id)) return;
            selected = id;
        }
        if (valid() && session.transport.confirmMusicSource())
            log('Confirmed preselected factory CarLife music source for pending PCM');
    }
    function watchSource(session, found, source, token, started) {
        session.sourceRetry = {source, entry:String(found.entry.id), phone:found.phone.uniqueID,
            token, after:started + 1800, until:started + 9000};
    }
    async function select(session, manual) {
        if (!session) return manual ? unavailable() : undefined;
        const retry = !manual && session.sourceRetry;
        const valid = () => current() === session && (manual || (!session.sourceDone && !session.preselected &&
            (!late(session) || session.advances >= 2) && !session.nativeMusic && !session.paused && !session.routePending &&
            (!retry || (retry === session.sourceRetry && now() <= retry.until &&
                session.advances >= 2 && playbackGuard(session) === retry.token))));
        if (!valid()) return manual ? unavailable() : undefined;
        if (manual) finishSelection(session);
        const hmi = await proxy(menuKey, 'HMI_CID');
        const read = () => Promise.all([hmi.getValue('menu', 1400), devices()]);
        const [menu, list] = await read();
        if (!valid()) return manual ? unavailable() : undefined;
        const found = target(menu, list, manual);
        if (!found) {
            if (retry) finishSelection(session);
            return manual ? unavailable() : undefined;
        }
        const selected = String(menu.selectedEntryId);
        const source = menu.menuEntries.find(row => String(row.id) === selected);
        const carlife = isCarLife(source);
        if (retry) {
            if (String(found.entry.id) !== retry.entry || found.phone.uniqueID !== retry.phone)
                return finishSelection(session);
            if (selected === retry.entry) return;
            if (!carlife || (retry.source !== null && selected !== retry.source)) return finishSelection(session);
        }
        if (!manual && session.originalSource !== undefined && session.originalSource !== selected && !carlife)
            return finishSelection(session);
        session.originalSource = selected;
        // On a warm start the previous Bluetooth selection can outlive the
        // first few progress reports. Watch once for a delayed CarLife claim.
        if (selected === String(found.entry.id)) {
            if (!manual && session.advances >= 2) {
                const token = playbackGuard(session);
                if (!late(session) && token && found.phone.uniqueID != null)
                    watchSource(session, found, null, token, now());
                else finishSelection(session);
            }
            return;
        }
        const players = ['ExternalDeviceBtA', 'ExternalDeviceBtB'];
        let playingBefore;
        if (!manual) {
            let linked = false;
            if (session.bluetoothAddress && peer) {
                if (!session.btPeer) session.btPeer = await peer(session.bluetoothAddress);
                const info = session.btPeer;
                if (!valid() || !info || !info.connected) { session.btPeer = null; return; }
                linked = info.names.some(n => normalize(n) === normalize(found.phone.friendlyName));
                if (info.names.length && !linked) return;
            }
            // CarLife model strings and user-assigned Bluetooth names often differ.
            // Require playback from the sole matching factory Bluetooth player.
            const results = await Promise.all(players.map(i => Promise.race([
                playerState(proxy, i, found.phone), new Promise(resolve => setTimeout(() => resolve(false), 1100))
            ])));
            // Some phones expose AVRCP state only after the source is selected.
            // In that case require two music-focus reports and matching phone names.
            const name = normalize(session.name), bt = normalize(found.phone.friendlyName);
            const sameModel = linked || (name && name === bt);
            // Some head units expose a user-assigned BT alias and no AVRCP
            // until selected. Only fall back from CarLife itself, never radio/USB.
            playingBefore = players[results.indexOf('play')];
            if (!playingBefore && results.includes('pause')) {
                if (retry) finishSelection(session);
                return;
            }
            const advancing = carlife && session.advances >= 2;
            if (!valid() || (late(session) && !advancing) || (!playingBefore && !advancing &&
                !(session.focusReports >= 2 && sameModel))) return;
        }
        const [fresh, phones] = await read();
        const latest = target(fresh, phones, manual);
        if (!valid() || !latest || String(fresh.selectedEntryId) !== selected ||
            String(latest.entry.id) !== String(found.entry.id) || latest.phone.uniqueID !== found.phone.uniqueID) {
            if (manual) unavailable();
            if (retry) finishSelection(session);
            return;
        }
        const transport = session.transport;
        const started = now();
        const token = !manual && carlife && (playingBefore || session.advances >= 2) && playbackGuard(session);
        const guard = playingBefore && session.advances >= 2 && token;
        // A successful method call does not guarantee BMW changed sources. Arm at most
        // one retry, including on RPC timeout, then verify the menu before sending it.
        if (!retry && token && latest.phone.uniqueID != null) {
            watchSource(session, latest, selected, token, started);
        } else finishSelection(session);
        if (!manual) session.switchingSource = true;
        await hmi.callMethod('selectMenuEntry', {id: latest.entry.id}, 1600);
        log('Requested factory Bluetooth media source ' + (manual ? 'manually' : retry ? 'on retry' : 'automatically'));
        await new Promise(resolve => setTimeout(resolve, 550));
        if (current() !== session) return;
        const after = await hmi.getValue('menu', 1400);
        const confirmed = after && String(after.selectedEntryId) === String(latest.entry.id);
        log(confirmed ? 'Factory Bluetooth source selected' : 'Factory Bluetooth source selection unconfirmed');
        // The selected entry can revert just after this read. Keep the original
        // deadline and token, but stop immediately on a third source.
        if (!confirmed && after && String(after.selectedEntryId) !== selected) finishSelection(session);
        if (!confirmed && manual) unavailable();
        if (!confirmed || !guard || current() !== session || session.paused || session.nativeMusic || session.routePending) return;
        // Restore only a confirmed play -> pause transition on the same Bluetooth player.
        if (await playerState(proxy, playingBefore, latest.phone) !== 'pause') return;
        const [finalMenu, finalPhones] = await read();
        const final = target(finalMenu, finalPhones, false);
        if (!final || current() !== session || session.paused || session.nativeMusic || session.routePending ||
            now() - started > 2200 || final.phone.uniqueID !== latest.phone.uniqueID ||
            String(final.entry.id) !== String(latest.entry.id) ||
            String(finalMenu.selectedEntryId) !== String(latest.entry.id)) return;
        if (transport.resumeAfterSwitch(guard)) log('Requested play after confirmed Bluetooth source pause');
    }
    function observe(session, data) {
        // Require two consecutive idle polls before retiring a live PCM route.
        session.idlePolls = data.nativeMusic ? 0 : (session.idlePolls || 0) + 1;
        session.nativeMusic = !!data.nativeMusic || (!!session.nativeMusic && session.idlePolls < 2);
        const delta = data.position - session.lastPosition;
        const advancing = delta > 0 && (delta <= 6 || (delta >= 1000 && delta <= 6000));
        session.advances = !data.paused && advancing
            ? (session.advances || 0) + 1 : 0;
        session.lastPosition = data.position;
        session.paused = data.paused;
        // Give incoming PCM a chance to open the native route before switching to Bluetooth.
        // A stuck route or a single old packet must not hold off fallback indefinitely.
        session.startingPolls = data.nativeStarting ? (session.startingPolls || 0) + 1 : 0;
        session.routePending = data.routePending || (data.nativeStarting && session.startingPolls <= 3);
        session.focusReports = data.focus && !data.paused ? (session.focusReports || 0) + 1 : 0;
        session.preselected = !!(data.preselected && !session.paused && !session.nativeMusic &&
            !session.routePending && session.transport && session.transport.confirmMusicSource);
        if (session.preselected) {
            if (!session.confirmingMusic && !session.manualPending && !session.switchingSource &&
                (!session.checkMusicAfter || now() >= session.checkMusicAfter)) {
                session.checkMusicAfter = now() + 3500;
                session.confirmingMusic = true;
                confirmMusicSource(session).catch(log).then(() => { session.confirmingMusic = false; });
            }
            return;
        }
        const retry = session.sourceRetry;
        if (retry) {
            if (session.nativeMusic || session.paused || session.routePending ||
                now() > retry.until || playbackGuard(session) !== retry.token) return finishSelection(session);
            if (now() < retry.after || session.advances < 2) return;
        }
        if (session.nativeMusic || session.paused || session.routePending || session.sourceDone || session.selecting ||
            now() - session.since < 1800 || (late(session) && (session.advances < 2 || (!retry && session.advances > 6)))) return;
        session.selecting = true;
        select(session, false).catch(log).then(() => { session.selecting = session.switchingSource = false; });
    }
    return {observe, manual: async () => {
        const session = current();
        if (!session || session.manualPending || session.switchingSource) unavailable();
        session.manualPending = true;
        try { await select(session, true); }
        finally { session.manualPending = false; }
    }};
}

module.exports = {create, target};
