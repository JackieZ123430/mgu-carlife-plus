'use strict';

const {fork, spawn} = require('child_process');
const {create} = require('./carlife-wireless');
const {monitor} = require('./carlife-mute-monitor');

const verifiedWifiUid = 65534;

function startWorker(peer, hooks, logger) {
    const child = fork(__filename, [peer.local, peer.address, peer.interface,
        peer.transport || '', peer.pairedBluetoothAddress || ''], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    });
    let stopping = false;
    let watchdog;
    let stopMuteMonitor;
    let unmutedAt = 0, generation = 1;
    const playbackGuard = () => !stopping && child.connected && unmutedAt &&
        Date.now() - unmutedAt < 1000 ? generation : 0;
    child.on('message', message => {
        if (!message) return;
        if (message.kind === 'audio') logger('Wireless audio received: ' + message.totals);
        if (message.kind === 'audioBridge') logger('Wireless factory audio: ' + message.totals);
        if (stopping) return;
        if (message.kind === 'video') {
            if (!stopMuteMonitor) stopMuteMonitor = monitor(muted => {
                if (!stopping && child.connected) child.send({kind: 'factoryMute', muted}, () => {});
            }, logger, muted => {
                if (muted !== false) ++generation;
                unmutedAt = muted === false ? Date.now() : 0;
            });
            hooks.video();
        }
        if (message.kind === 'input') ++generation;
        if (message.kind === 'mutePause') logger('Wireless CarLife sent pause after factory mute');
        if (message.kind === 'muteResume') logger('Wireless CarLife sent play after factory unmute');
        if (message.kind === 'name') hooks.name(message.name);
        if (message.kind === 'bluetoothAddress' && hooks.bluetoothAddress) hooks.bluetoothAddress(message.address);
        if (message.kind === 'desktop' && hooks.desktop) hooks.desktop();
        if (message.kind === 'command') logger('Phone control command ' + message.service);
        if (message.kind === 'progress') {
            logger('Wireless transport ' + message.stage);
            if (hooks.progress) hooks.progress(message.stage);
        }
        if (message.kind === 'error') {
            logger('Wireless transport error: ' + message.code);
            if (hooks.error) hooks.error(message.code);
        }
        if (message.kind === 'mediaState' && hooks.mediaState) hooks.mediaState(message);
        if (message.kind === 'statistics') {
            logger('Wireless native frames: ' + message.accepted + ' accepted, ' +
                message.dropped + ' dropped, ' + message.packets + ' submitted');
        }
    });
    child.once('error', error => {
        logger('Wireless worker error: ' + error.code);
        hooks.done(true);
    });
    child.once('exit', (code, signal) => {
        logger('Wireless worker exit: code=' + code + ' signal=' + signal + ' requested=' + stopping);
        clearTimeout(watchdog);
        if (stopMuteMonitor) stopMuteMonitor();
        hooks.done(!stopping && (code === 2 ? 'PLAYER_REJECTED_VIDEO' : code !== 0 || !!signal));
    });
    return {playbackGuard, confirmMusicSource() {
        if (stopping || !child.connected) return false;
        child.send({kind:'confirmMusicSource'}, () => {});
        return true;
    }, resumeAfterSwitch(token) {
        if (!token || token !== playbackGuard()) return false;
        ++generation;
        child.send({kind:'resumeAfterSwitch'}, () => {});
        return true;
    }, cancel() {
        if (stopping || !child.connected) return;
        stopping = true;
        child.send({kind: 'stop'}, () => {});
        watchdog = setTimeout(() => child.kill('SIGTERM'), 2000);
    }};
}

// The normal hotspot selection does not run the Bluetooth/P2P handoff helper.
// Give only the selected on-link phone a bounded egress lease before opening TCP.
function startTransport(peer, hooks, logger) {
    if (peer.interface !== 'wlan_bridge' || peer.transport === 'factory-p2p-bridge') {
        return startWorker(peer, hooks, logger);
    }
    const args = [__dirname + '/carlife-hotspot-egress.py', peer.local, peer.address];
    if (peer.discoveryMac) args.push(peer.discoveryMac);
    const helper = spawn('/var/opt/mgu-python/current/bin/python3', args, {stdio: ['pipe', 'pipe', 'pipe']});
    let worker, stopping = false, finished = false, buffer = '';
    let diagnostic = '', conflict = false;
    const timer = setTimeout(() => fail('HOTSPOT_ROUTE_TIMEOUT'), 6500);
    function release() {
        clearTimeout(timer);
        helper.stdin.end();
    }
    function done(failed) {
        if (finished) return;
        finished = true;
        release();
        hooks.done(failed);
    }
    function fail(code) {
        if (stopping || finished) return;
        if (hooks.error) hooks.error(code);
        if (worker) worker.cancel();
        helper.kill('SIGTERM');
        done(true);
    }
    helper.stdin.on('error', () => {});
    helper.stderr.on('data', chunk => {
        // Only log fixed status codes, never a phone address or raw exception.
        diagnostic = (diagnostic + chunk.toString()).slice(-512);
        const lines = diagnostic.split('\n');
        diagnostic = lines.pop();
        for (const code of lines) {
            if (/^HOTSPOT_ARP_(MISSING|INCOMPLETE|UNKNOWN|CONFLICT|RESOLVED|STATIC|RECOVERED|UNAVAILABLE|UNVERIFIED)$/.test(code)) {
                if (code === 'HOTSPOT_ARP_CONFLICT') conflict = true;
                logger('Hotspot neighbor: ' + code);
            } else logger('Hotspot route helper reported a diagnostic');
        }
    });
    helper.once('error', () => fail('HOTSPOT_ROUTE_UNAVAILABLE'));
    helper.once('close', code => {
        if (!stopping && !finished && (!worker || code !== 0))
            fail(conflict ? 'HOTSPOT_ARP_CONFLICT' : 'HOTSPOT_ROUTE_UNAVAILABLE');
    });
    helper.stdout.on('data', chunk => {
        if (stopping || finished || worker) return;
        buffer += chunk.toString();
        if (buffer.length > 256) return fail('HOTSPOT_ROUTE_UNAVAILABLE');
        if (!buffer.includes('\n')) return;
        try {
            if (JSON.parse(buffer.split('\n')[0]).ready !== true) return fail('HOTSPOT_ROUTE_UNAVAILABLE');
            clearTimeout(timer);
            worker = startWorker(peer, Object.assign({}, hooks, {done}), logger);
        } catch (_) { fail('HOTSPOT_ROUTE_UNAVAILABLE'); }
    });
    return {
        playbackGuard: () => !stopping && worker && worker.playbackGuard(),
        confirmMusicSource: () => !stopping && !finished && worker && worker.confirmMusicSource(),
        resumeAfterSwitch: token => !stopping && worker && worker.resumeAfterSwitch(token),
        cancel() {
            if (stopping) return;
            stopping = true;
            if (worker) worker.cancel();
            else helper.kill('SIGTERM');
            done(false);
        }
    };
}

// Keep these counters local to one phone connection. Navigation and speech do not
// tell us whether the OEM music source is working.
function createMediaState() {
    let forwarded = 0, incoming = 0, retries = 0;
    return (stats, music) => {
        // Legacy bridges do not have a separate musicForwarded counter.
        const count = Number.isSafeInteger(stats.musicForwarded) ? stats.musicForwarded : music.packets;
        const nativeMusic = count > forwarded && stats.musicRouteState === 4;
        const preselected = !nativeMusic && music.packets > incoming && stats.oemMusicRouteState === 4 &&
            stats.musicRouteOwned === false && stats.musicFocusRequested === true && stats.musicPaused === false &&
            !stats.musicAnnounced && ['unconfigured','inactive','unowned'].includes(stats.musicLastDrop);
        // Allow a poll for the final asynchronous connect to settle. Without fresh
        // music packets, an old route error must not delay Bluetooth playback.
        const nativeStarting = music.packets > incoming && stats.musicConfigured === true &&
            stats.musicFocusRequested === true && stats.musicAnnounced === true &&
            stats.musicLastDrop === 'route' && (stats.musicRetries < 2 || stats.musicRetries > retries);
        forwarded = count;
        incoming = music.packets;
        retries = stats.musicRetries;
        return {kind: 'mediaState', nativeStarting, nativeMusic, preselected, position: music.position,
            routePending: stats.musicStopPending === true || stats.musicFocusLossPending === true,
            focus: stats.musicFocusRequested === true, paused: stats.musicPaused === true};
    };
}

function runWorker(local, address, interfaceName, transport, pairedBluetoothAddress) {
    if (process.getuid() !== 0 || !process.send) throw Error('Invalid transport worker launch');
    const send = message => { if (process.connected) process.send(message); };
    let rejectedSince;
    let playerRejected = false;
    let lastAudioReport;
    let lastNativeAudioReport;
    const mediaState = createMediaState();
    function reportAudio(audio) {
        const totals = ['music', 'navigation', 'speech', 'encodedMusic'].map(name => {
            const {packets, bytes, rate, channels, bits} = audio[name];
            return name + '=' + packets + ' packets/' + bytes + ' bytes' +
                (rate ? ' ' + rate + 'Hz/' + channels + 'ch/' + bits + 'bit' : '');
        }).join(', ');
        if (totals !== lastAudioReport) {
            lastAudioReport = totals;
            send({kind: 'audio', totals});
        }
    }
    const wireless = create({
        beforeTransport() {
            // The factory bridge authenticates this socket before the drop.
            // Create all phone TCP sockets using the P18 Wi-Fi routing identity.
            process.setgroups([]);
            process.setgid(verifiedWifiUid);
            process.setuid(verifiedWifiUid);
        },
        onName: name => send({kind: 'name', name}),
        onBluetoothAddress: address => send({kind: 'bluetoothAddress', address}),
        onDesktop: () => send({kind: 'desktop'}),
        onInput: () => send({kind:'input'}),
        onCommand: service => send({kind: 'command', service: '0x' + service.toString(16)}),
        onProgress: stage => send({kind: 'progress', stage}),
        onStats(stats, audio) {
            send({kind: 'statistics', accepted: stats.accepted, dropped: stats.dropped, packets: stats.videoPackets});
            if (stats.audioBridge === 1 && [stats.audioPackets, stats.audioForwarded, stats.audioDropped,
                stats.audioRejectedControls, stats.musicRouteState].every(Number.isSafeInteger)) {
                const totals = stats.audioForwarded + '/' + stats.audioPackets + ' samples forwarded, ' +
                    stats.audioDropped + ' samples dropped, ' + stats.audioRejectedControls +
                    ' controls rejected, media route state=' + stats.musicRouteState +
                    ', OEM=' + stats.oemMusicRouteState + ', owned=' + stats.musicRouteOwned +
                    ', retries=' + stats.musicRetries + ', music drop=' + stats.musicLastDrop +
                    ', focus=' + stats.musicFocusRequested + ', paused=' + stats.musicPaused;
                if (lastNativeAudioReport !== totals) {
                    lastNativeAudioReport = totals;
                    send({kind: 'audioBridge', totals});
                }
            }
            if (lastAudioReport !== undefined || Object.values(audio).some(channel => channel.packets > 0)) {
                reportAudio(audio);
            }
            if (stats.accepted > 0) {
                if (rejectedSince !== null) send({kind: 'video'});
                rejectedSince = null;
                send(mediaState(stats, audio.music));
            } else if (stats.dropped > 0 && rejectedSince !== null) {
                if (rejectedSince === undefined) rejectedSince = Date.now();
                if (Date.now() - rejectedSince >= 4000) {
                    playerRejected = true;
                    wireless.close();
                }
            }
        },
        onAudioReceived: reportAudio,
        onDone(failed) {
            setTimeout(() => process.exit(playerRejected ? 2 : failed ? 1 : 0), 70);
        },
        onError(error) {
            const code = String(error.code || error.message || error);
            send({kind: 'error', code: /^[A-Za-z0-9_ .:-]{2,100}$/.test(code) ? code : 'SESSION_FAILED'});
        }
    });
    process.on('message', message => {
        if (!message) return;
        if (message.kind === 'stop') wireless.close();
        if (message.kind === 'confirmMusicSource') wireless.confirmMusicSource();
        if (message.kind === 'resumeAfterSwitch') wireless.resumeAfterSwitch();
        if (message.kind === 'factoryMute' && typeof message.muted === 'boolean' && wireless.setMusicMuted(message.muted))
            send({kind: message.muted ? 'mutePause' : 'muteResume'});
    });
    process.on('disconnect', () => wireless.close());
    process.on('SIGTERM', () => wireless.close());
    wireless.connectKnown({local, address, interface: interfaceName, transport, pairedBluetoothAddress});
}

if (require.main === module) runWorker(...process.argv.slice(2));
module.exports = {startTransport, createMediaState};
