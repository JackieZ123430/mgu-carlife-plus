'use strict';

const menuKey = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const playerKey = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const normalize = s => typeof s === 'string' ? s.toLowerCase().replace(/[\s_-]/g, '') : '';
const bluetooth = row => row && row.enabled === true && ['BLUETOOTH', 14].includes(row.iconKind) &&
    /^[1-9]\d{0,18}$/.test(String(row.id));

function target(menu, devices, manual) {
    if (!menu || !['FRONT', 0].includes(menu.sink) || !Array.isArray(menu.menuEntries) ||
        !Array.isArray(devices) || devices.some(d => (d.active || []).some(
            role => ['CARPLAY', 'ANDROID_AUTO', 'MIRACAST'].includes(role)))) return;
    const rows = menu.menuEntries.filter(bluetooth);
    const connected = devices.filter(d => (d.connectedTechnologies || []).includes('BT') &&
        ((d.active || []).includes('BT_AUDIO') || (d.configured || []).includes('BT_AUDIO')));
    if (connected.length !== 1 || rows.length !== 1) return;
    const phone = connected[0], entry = rows[0];
    if (!manual && (!normalize(phone.friendlyName) ||
        normalize(phone.friendlyName) !== normalize(entry.name))) return;
    return {phone, entry};
}

async function playing(proxy, instance, phone) {
    try {
        const player = await proxy(playerKey, instance);
        const [state, info] = await Promise.all([player.getValue('playerState', 900), player.getValue('deviceInfo', 900)]);
        return ['PLAYER_STATE_PLAY', 1].includes(state) && info &&
            ((info.deviceId && info.deviceId === phone.uniqueID) ||
             (normalize(info.name) && normalize(info.name) === normalize(phone.friendlyName)));
    } catch (_) { return false; }
}

function unavailable() {
    const error = Error('CARLIFE_BT_SOURCE_UNAVAILABLE');
    error.userMessage = '请在原车媒体菜单中选择已连接手机的蓝牙音频';
    throw error;
}

function create({proxy, devices, current, peer, log, now = Date.now}) {
    async function select(session, manual) {
        const valid = () => current() === session && (manual || (!session.sourceDone &&
            now() - session.since < 45000 && !session.nativeMusic && !session.paused));
        if (!session || !valid()) return manual ? unavailable() : undefined;
        if (manual) session.sourceDone = true;
        const hmi = await proxy(menuKey, 'HMI_CID');
        const read = () => Promise.all([hmi.getValue('menu', 1400), devices()]);
        const [menu, list] = await read();
        if (!valid()) return manual ? unavailable() : undefined;
        const found = target(menu, list, manual);
        if (!found) return manual ? unavailable() : undefined;
        const selected = String(menu.selectedEntryId);
        if (!manual && session.originalSource !== undefined && session.originalSource !== selected) {
            session.sourceDone = true;
            return;
        }
        session.originalSource = selected;
        if (selected === String(found.entry.id)) { session.sourceDone = true; return; }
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
            const results = await Promise.all(['ExternalDeviceBtA', 'ExternalDeviceBtB'].map(i => Promise.race([
                playing(proxy, i, found.phone), new Promise(resolve => setTimeout(() => resolve(false), 1100))
            ])));
            // Some phones expose AVRCP state only after the source is selected.
            // In that case require two music-focus reports and matching phone names.
            const name = normalize(session.name), bt = normalize(found.phone.friendlyName);
            const sameModel = linked || (name && name === bt);
            if (!valid() || (!results.some(Boolean) && !(session.focusReports >= 2 && sameModel))) return;
        }
        const [fresh, phones] = await read();
        const latest = target(fresh, phones, manual);
        if (!valid() || !latest || String(fresh.selectedEntryId) !== selected ||
            String(latest.entry.id) !== String(found.entry.id) || latest.phone.uniqueID !== found.phone.uniqueID) {
            if (manual) unavailable();
            return;
        }
        session.sourceDone = true;
        await hmi.callMethod('selectMenuEntry', {id: latest.entry.id}, 1600);
        log('Requested factory Bluetooth media source ' + (manual ? 'manually' : 'automatically'));
        await new Promise(resolve => setTimeout(resolve, 550));
        if (current() !== session) return;
        const after = await hmi.getValue('menu', 1400);
        const confirmed = after && String(after.selectedEntryId) === String(latest.entry.id);
        log(confirmed ? 'Factory Bluetooth source selected' : 'Factory Bluetooth source selection unconfirmed');
        if (!confirmed && manual) unavailable();
    }
    function observe(session, data) {
        session.nativeMusic = session.nativeMusic || data.nativeMusic;
        session.paused = data.paused;
        session.focusReports = data.focus && !data.paused ? (session.focusReports || 0) + 1 : 0;
        if (session.nativeMusic || session.paused || session.sourceDone || session.selecting ||
            now() - session.since < 1800 || now() - session.since >= 45000) return;
        session.selecting = true;
        select(session, false).catch(log).then(() => { session.selecting = false; });
    }
    return {observe, manual: async () => {
        const session = current();
        if (!session || session.manualPending) unavailable();
        session.manualPending = true;
        try { await select(session, true); }
        finally { session.manualPending = false; }
    }};
}

module.exports = {create, target};
