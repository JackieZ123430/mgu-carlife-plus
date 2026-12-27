'use strict';

const fs = require('fs');
const crypto = require('crypto');

const interfaces = ['wlan0', 'wlan_bridge'];
const retryMs = 15000;
// Short enough that Wi-Fi discovery fallback connects within ~4s of opening CarLife+ on the phone.
const directRetryMs = 4000;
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

function create({file, wireless, connect, connectDirect, pairBMW, show, log, isWifiReady, wakeWifi,
    now = monotonicMs, wallNow = Date.now}) {
    const direct = typeof connectDirect === 'function';
    const directDisabledFile = file + '.direct-disabled';
    let directEnabled = direct && !fs.existsSync(directDisabledFile);
    let saved;
    if (!direct) {
        try { saved = loadPreference(file); }
        catch (error) { if (error.code !== 'ENOENT') log(error); }
    }

    let rememberNext = false;
    let enrollment = 0;
    let pauseUntilGone = false;
    let absentSince;
    let retryAt = 0;
    let wifiWakeAt = 0;
    let wifiWakeCount = 0;
    let lastPoll;
    let inProgress = false;
    let stopped = false;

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
            pauseUntilGone = false;
            retryAt = 0;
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
        rememberNext = false;
        pauseUntilGone = true;
        absentSince = undefined;
    }

    function connectManually(id) {
        if (!rememberNext) {
            const manualGeneration = ++enrollment;
            pauseUntilGone = false;
            return connect(id, {allowed: () => !stopped && enrollment === manualGeneration});
        }
        const identity = wireless.identityFor(id);
        if (!identity) {
            const error = Error('CARLIFE_WIFI_IDENTITY_UNAVAILABLE');
            error.userMessage = '正在确认手机的 Wi-Fi 地址，请稍后再选。';
            throw error;
        }
        const configuring = ++enrollment;
        const allowed = () => !stopped && enrollment === configuring;
        return connect(id, {identity, allowed, async onFirstFrame(isCurrent, bluetoothAddress) {
            if (!rememberNext || !allowed() || !isCurrent()) return;
            savePreference(file, identity);
            saved = identity;
            rememberNext = false;
            pauseUntilGone = false;
            absentSince = undefined;
            retryAt = 0;
            log('Wireless CarLife phone remembered for automatic connection');
            if (pairBMW) await pairBMW(bluetoothAddress, () => allowed() && isCurrent());
        }});
    }

    async function tick() {
        if (stopped || !(directEnabled || saved) || inProgress) return;
        inProgress = true;
        const preference = saved;
        const attemptGeneration = enrollment;
        try {
            const wallTime = wallNow();
            if (lastPoll !== undefined && wallTime - lastPoll >= returnMs) {
                pauseUntilGone = false;
                retryAt = 0;
                wifiWakeCount = 0;
                wifiWakeAt = 0;
            }
            lastPoll = wallTime;
            const view = await wireless.status();
            if (stopped || saved !== preference || ['connecting', 'connected'].includes(view.state)) return;
            const time = now();
            const allowed = () => !stopped && !pauseUntilGone &&
                (direct ? directEnabled && enrollment === attemptGeneration : saved === preference);
            const onFirstFrame = isCurrent => {
                if (!allowed() || !isCurrent()) return;
                log('Wireless CarLife automatic connection received video');
                return show(() => allowed() && isCurrent());
            };
            if (direct) {
                if (!allowed() || time < retryAt || !['searching', 'available'].includes(view.state)) return;
                try { await connectDirect({automatic: true, allowed, onFirstFrame}); }
                finally { if (enrollment === attemptGeneration) retryAt = now() + directRetryMs; }
                return;
            }
            const device = wireless.findRemembered(preference);
            if (isWifiReady && isWifiReady(preference.interface)) {
                wifiWakeCount = 0;
                wifiWakeAt = 0;
            } else if (!device && wakeWifi && !pauseUntilGone && time >= wifiWakeAt && wifiWakeCount < wifiWakeLimit) {
                wifiWakeAt = time + retryMs;
                wifiWakeCount++;
                if (!stopped && saved === preference) await wakeWifi();
                return;
            }
            if (!device) {
                if (absentSince === undefined) absentSince = time;
                if (time - absentSince >= returnMs) pauseUntilGone = false;
                return;
            }
            absentSince = undefined;
            if (pauseUntilGone || time < retryAt || !view.canConnect) return;
            retryAt = time + retryMs;
            log('Wireless CarLife remembered phone found; starting automatic connection');
            await connect(device, {automatic: true, identity: preference, allowed, onFirstFrame});
        } catch (error) {
            log(error);
        } finally {
            inProgress = false;
        }
    }

    return {status, toggle, pause, tick, connectManually, close() {
        stopped = true;
        ++enrollment;
    }};
}

module.exports = {create, interfaces, validIdentity, sameIdentity};
