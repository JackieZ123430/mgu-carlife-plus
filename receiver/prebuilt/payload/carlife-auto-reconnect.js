'use strict';

const fs = require('fs');
const crypto = require('crypto');

const interfaces = ['wlan0', 'wlan_bridge'];
const retryMs = 15000;
const directRetryMs = 30000;
const discoveryRetryMs = 4000;
const returnMs = 30000;
const wifiWakeLimit = 3;
const maxFileBytes = 512;

function monotonicMs() {
    const [seconds, nanos] = process.hrtime();
    return seconds * 1000 + Math.floor(nanos / 1000000);
}

function validIdentity(value) {
    return !!value && interfaces.includes(value.interface) && typeof value.mac === 'string' &&
        /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(value.mac) &&
        !/^00:00:00:00:00:00$/.test(value.mac) && !(parseInt(value.mac.slice(0, 2), 16) & 1);
}

function sameIdentity(a, b) {
    return validIdentity(a) && validIdentity(b) && a.interface === b.interface && a.mac === b.mac;
}

function loadPreference(file) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > maxFileBytes ||
            (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
            throw Error('Invalid CarLife auto-connect preference file');
        }
        const value = JSON.parse(fs.readFileSync(fd, 'utf8'));
        if (value.version !== 1 || !validIdentity(value)) throw Error('Invalid CarLife auto-connect preference');
        return {interface: value.interface, mac: value.mac};
    } finally {
        fs.closeSync(fd);
    }
}

function savePreference(file, identity) {
    if (!validIdentity(identity)) throw Error('Invalid CarLife Wi-Fi identity');
    const temporary = file + '.' + crypto.randomBytes(8).toString('hex') + '.new';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
        try {
            fs.writeFileSync(fd, JSON.stringify({version: 1, interface: identity.interface, mac: identity.mac}) + '\n');
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
        fs.renameSync(temporary, file);
    } finally {
        try { fs.unlinkSync(temporary); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
}

function create({file, wireless, connect, connectDirect, pairBMW, show, log, usbState, isWifiReady, wakeWifi,
    now = monotonicMs, wallNow = Date.now}) {
    const direct = typeof connectDirect === 'function';
    const directDisabledFile = file + '.direct-disabled';
    let directEnabled = direct && !fs.existsSync(directDisabledFile);
    let saved;
    try { saved = loadPreference(file); }
    catch (error) { if (error.code !== 'ENOENT') log(error); }

    let rememberNext = false;
    let enrollment = 0;
    let pauseUntilGone = false;
    let absentSince;
    let retryAt = 0;
    let directRetryAt = 0;
    let pairingMisses = 0;
    let negotiating = false;
    let checkingUsb = false;
    let usbUntil = 0;
    let wifiWakeAt = 0;
    let wifiWakeCount = 0;
    let lastPoll;
    let inProgress = false;
    let stopped = false;

    function cancelNegotiation() {
        if (negotiating && connectDirect.cancel) connectDirect.cancel();
        negotiating = false;
    }

    function status() {
        if (direct) return {enabled: directEnabled, rememberNext: false, direct: true};
        return {enabled: !!saved, rememberNext};
    }

    function toggle() {
        ++enrollment;
        if (direct) {
            if (directEnabled) {
                fs.closeSync(fs.openSync(directDisabledFile, 'wx', 0o600));
            } else {
                try { fs.unlinkSync(directDisabledFile); }
                catch (error) { if (error.code !== 'ENOENT') throw error; }
            }
            directEnabled = !directEnabled;
            cancelNegotiation();
            pauseUntilGone = false;
            retryAt = directRetryAt = pairingMisses = 0;
            return;
        }
        if (saved) {
            try { fs.unlinkSync(file); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            saved = undefined;
            rememberNext = false;
            log('Wireless CarLife automatic connection disabled');
        } else {
            rememberNext = !rememberNext;
        }
    }

    function pause() {
        ++enrollment;
        cancelNegotiation();
        lastPoll = wallNow();
        rememberNext = false;
        pauseUntilGone = true;
        absentSince = undefined;
    }

    function connectManually(id) {
        const selected = wireless.identityFor(id);
        // With Direct disabled a saved hotspot phone can rotate its private
        // address. Only a deliberate selection followed by verified video may
        // replace it. Never infer identity from the address or part of a MAC.
        const renewHotspot = !direct && saved && saved.interface === 'wlan_bridge' &&
            selected && selected.interface === saved.interface && !sameIdentity(saved, selected) &&
            !wireless.findRemembered(saved);
        if ((directEnabled && !connectDirect.pinned) || renewHotspot) {
            const generation = ++enrollment;
            cancelNegotiation();
            pauseUntilGone = false;
            absentSince = undefined;
            const allowed = () => !stopped && generation === enrollment;
            // A phone selected in the list uses the regular Wi-Fi transport,
            // even on installations which also support Bluetooth/Wi-Fi Direct.
            return connect(id, {identity: selected, rememberWifi: true, allowed,
                onFirstFrame(isCurrent, address, confirmed) {
                    if (!allowed() || !isCurrent() || !validIdentity(confirmed)) return;
                    if (renewHotspot && (!sameIdentity(selected, confirmed) || wireless.findRemembered(saved))) return;
                    if (!sameIdentity(confirmed, saved)) savePreference(file, confirmed);
                    saved = confirmed;
                    retryAt = 0;
                    log('Wireless CarLife verified the selected phone for automatic connection');
                }});
        }
        if (!rememberNext) {
            const manualGeneration = ++enrollment;
            pauseUntilGone = false;
            return connect(id, {allowed: () => !stopped && enrollment === manualGeneration});
        }
        const identity = selected;
        if (!identity) {
            const error = Error('CARLIFE_WIFI_IDENTITY_UNAVAILABLE');
            error.userMessage = '正在确认手机的 Wi-Fi 地址，请稍后再选。';
            throw error;
        }
        const configuring = ++enrollment;
        const allowed = () => !stopped && enrollment === configuring;
        return connect(id, {identity, allowed, async onFirstFrame(isCurrent, bluetoothAddress, confirmed) {
            if (!rememberNext || !allowed() || !isCurrent() || !sameIdentity(confirmed, identity)) return;
            savePreference(file, confirmed);
            saved = confirmed;
            rememberNext = false;
            pauseUntilGone = false;
            absentSince = undefined;
            retryAt = 0;
            log('Wireless CarLife phone remembered for automatic connection');
            if (pairBMW) await pairBMW(bluetoothAddress, () => allowed() && isCurrent());
        }});
    }

    async function tick() {
        if (stopped) return;
        const live = wireless.mediaSession && wireless.mediaSession();
        const pending = wireless.pendingSession && wireless.pendingSession();
        const enabled = direct ? directEnabled : !!saved;
        if (!enabled && !live && !pending) return;
        if (usbState) {
            if (checkingUsb) return;
            const generation = enrollment;
            checkingUsb = true;
            try {
                const usb = await usbState();
                if (stopped || generation !== enrollment || usb === 'unknown') return;
                if (usb === 'active' || usb === 'pending') {
                    // Android may disappear briefly when switching to USB accessory mode.
                    usbUntil = now() + 6000;
                    const current = wireless.mediaSession();
                    const opening = wireless.pendingSession();
                    // A USB cable alone never tears down established wireless video.
                    // Only release a session that is still the one observed before the read.
                    if (usb === 'active' && current && (current === live || current === pending)) {
                        log('Factory USB CarLife active, releasing wireless projection');
                        wireless.disconnect();
                    } else if (opening && (usb === 'active' || opening.automatic) &&
                        (opening === pending || (!pending && !live && negotiating))) {
                        // A confirmed USB takeover also supersedes a manual
                        // wireless attempt. Merely plugging in must not cancel it.
                        wireless.disconnect();
                    }
                    if (negotiating && !current) {
                        ++enrollment;
                        cancelNegotiation();
                    }
                    return;
                }
                if (now() < usbUntil) return;
            } finally { checkingUsb = false; }
        }
        if (!enabled || live || pending) return;
        if (inProgress) {
            // A Direct helper can wait up to 85 s. Yield only while idle, never
            // tear down a transport that has already started connecting.
            if (negotiating && saved && !connectDirect.pinned) {
                const generation = enrollment;
                const view = await wireless.status();
                if (negotiating && generation === enrollment && view.state === 'available' &&
                    view.canConnect && wireless.findRemembered(saved)) {
                    ++enrollment;
                    cancelNegotiation();
                    directRetryAt = now() + directRetryMs;
                }
            }
            return;
        }
        inProgress = true;
        const preference = saved;
        const attemptGeneration = enrollment;
        try {
            const wallTime = wallNow();
            if (lastPoll !== undefined && wallTime - lastPoll >= returnMs) {
                pauseUntilGone = false;
                retryAt = directRetryAt = pairingMisses = 0;
                wifiWakeCount = 0;
                wifiWakeAt = 0;
            }
            lastPoll = wallTime;
            const view = await wireless.status();
            if (stopped || enrollment !== attemptGeneration || saved !== preference ||
                ['connecting', 'connected'].includes(view.state)) return;
            const time = now();
            const allowed = () => !stopped && !pauseUntilGone && now() >= usbUntil &&
                enrollment === attemptGeneration && saved === preference && (!direct || directEnabled);
            const useSaved = preference && (!direct || !connectDirect.pinned);
            const device = useSaved && wireless.findRemembered(preference);
            if (useSaved && pauseUntilGone) {
                // Some units keep polling between trips. Resume only when the
                // remembered phone returns after a sustained absence. Never
                // immediately start a Bluetooth attempt after a manual stop.
                if (!device) {
                    if (absentSince === undefined) absentSince = time;
                    return;
                }
                if (absentSince !== undefined && time - absentSince >= returnMs) pauseUntilGone = false;
                absentSince = undefined;
                if (pauseUntilGone) return;
            }
            const firstFrame = isDirect => isCurrent => {
                if (!allowed() || !isCurrent()) return;
                log('Wireless CarLife automatic connection received video');
                return show(() => allowed() && isCurrent(), isDirect);
            };
            const connectSaved = async (id, snapshot) => {
                if (!id || !allowed() || now() < retryAt || !snapshot.canConnect ||
                    (direct && connectDirect.pinned)) return;
                wifiWakeCount = wifiWakeAt = pairingMisses = 0;
                absentSince = undefined;
                retryAt = now() + retryMs;
                log('Wireless CarLife remembered phone found; starting automatic connection');
                await connect(id, {automatic: true, identity: preference, allowed, onFirstFrame: firstFrame(false)});
            };
            if (device) {
                await connectSaved(device, view);
                return;
            }
            if (useSaved && allowed()) {
                if (isWifiReady && isWifiReady(preference.interface)) {
                    wifiWakeCount = wifiWakeAt = 0;
                } else if (wakeWifi && time >= wifiWakeAt && wifiWakeCount < wifiWakeLimit) {
                    wifiWakeAt = time + retryMs;
                    wifiWakeCount++;
                    await wakeWifi();
                    return;
                }
            }
            if (direct) {
                if (!allowed() || time < directRetryAt || !['searching', 'available'].includes(view.state)) return;
                negotiating = true;
                let delay = directRetryMs;
                try {
                    const result = await connectDirect({automatic: true, allowed, onFirstFrame: firstFrame(true),
                        // A saved phone may have appeared while the Bluetooth helper ran.
                        tryRemembered: useSaved ? async () => {
                            if (!allowed() || connectDirect.pinned) return;
                            const fresh = await wireless.status();
                            if (!allowed() || fresh.state !== 'available') return;
                            await connectSaved(wireless.findRemembered(preference), fresh);
                        } : undefined});
                    if (allowed() && result && result.waitingForPairing && !connectDirect.pinned) {
                        // Fast discovery during startup only. LAN discovery keeps polling independently.
                        if (++pairingMisses <= 3) delay = discoveryRetryMs;
                    } else if (allowed()) pairingMisses = 0;
                } finally {
                    negotiating = false;
                    if (enrollment === attemptGeneration) directRetryAt = now() + delay;
                }
                return;
            }
        } catch (error) {
            log(error);
        } finally {
            inProgress = false;
        }
    }

    return {status, toggle, pause, tick, connectManually, close() {
        stopped = true;
        ++enrollment;
        cancelNegotiation();
    }};
}

module.exports = {create, interfaces, validIdentity, sameIdentity};
