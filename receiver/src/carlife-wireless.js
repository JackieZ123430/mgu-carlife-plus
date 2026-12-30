'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const dgram = require('dgram');
const {start} = require('./carlife-wireless-session');
const {interfaces, sameIdentity, validIdentity} = require('./carlife-auto-reconnect');

const directory = '/run/owner-carlife-wireless';
const bridgePath = directory + '/bridge.sock';
const discoveryPath = directory + '/discovery/';
const announcement = Buffer.from('CarlifeHost');
const presenceTime = 8500;
const limit = 8 * 1024 * 1024;

function ipv4(value) {
    return value.split('.').reduce((total, octet) => (total * 256 + Number(octet)) >>> 0, 0);
}

function endpoint(address, requiredInterface) {
    if (typeof address !== 'string' || !net.isIPv4(address)) throw Error('INVALID_PHONE_ADDRESS');
    const interfaces = os.networkInterfaces();
    const matches = [];
    for (const name of Object.keys(interfaces)) {
        if (requiredInterface && name !== requiredInterface) continue;
        if (!/^(wlan[0-9]+|wlan_bridge|p2p[-0-9a-z]*)$/.test(name)) continue;
        for (const adapter of interfaces[name]) {
            if (adapter.family !== 'IPv4' || !net.isIPv4(adapter.netmask)) continue;
            const own = ipv4(adapter.address);
            const remote = ipv4(address);
            const mask = ipv4(adapter.netmask);
            const subnet = (own & mask) >>> 0;
            const broadcast = (subnet | ~mask) >>> 0;
            if (((remote & mask) >>> 0) === subnet && remote !== own && remote !== subnet && remote !== broadcast) {
                matches.push({local: adapter.address, address, interface: name});
            }
        }
    }
    if (matches.length !== 1) throw Error('PHONE_NOT_ON_WIFI');
    return matches[0];
}

function isDirectInterface(peer) {
    return Boolean(peer && (peer.transport === 'factory-p2p-bridge' ? peer.interface === 'wlan_bridge' :
        /^p2p[-a-z0-9]{1,12}$/.test(peer.interface)));
}

function neighborInfo(peer) {
    try {
        for (const line of fs.readFileSync('/proc/net/arp', 'utf8').split('\n')) {
            const fields = line.trim().split(/\s+/);
            if (fields[0] === peer.address && fields[5] === peer.interface) {
                if (!(parseInt(fields[2], 16) & 2)) return {state:'incomplete'};
                const identity = {interface: peer.interface, mac: fields[3].toLowerCase()};
                return validIdentity(identity) ? {state:'resolved', identity} : {state:'unknown'};
            }
        }
        return {state:'missing'};
    } catch (_) { return {state:'unknown'}; }
}

function neighborIdentity(peer) {
    return neighborInfo(peer).identity || null;
}

function create(options = {}) {
    let active;
    let closed = false;
    let errorMessage = '';
    let socket;
    let listenError = false;
    let retryAt = 0;
    const sightings = new Map();
    const names = options.phoneNames;
    let nextId = 0;

    function listen() {
        if (socket || closed || Date.now() < retryAt) return;
        const listener = dgram.createSocket('udp4');
        socket = listener;
        listener.on('error', () => {
            listenError = true;
            retryAt = Date.now() + 5000;
            socket = null;
            try { listener.close(); } catch (_) {}
        });
        listener.on('listening', () => { listenError = false; });
        listener.on('message', (body, remote) => {
            if (!body.equals(announcement)) return;
            observe(remote.address, Date.now());

        });
        listener.bind(7999, '0.0.0.0');
    }

    function observe(address, seenAt, identity) {
        const now = Date.now();
        if (!Number.isSafeInteger(seenAt) || seenAt > now + 1000 || now - seenAt > presenceTime) return;
        let peer;
        try { peer = endpoint(address); } catch (_) { return; }
        let phone = sightings.get(address);
        if (!phone) {
            if (sightings.size >= 16) prune();
            if (sightings.size >= 16) return;
            phone = {id: String(++nextId), address, seenAt};
            sightings.set(address, phone);
        }
        phone.seenAt = Math.max(phone.seenAt, seenAt);
        if (validIdentity(identity) && identity.interface === peer.interface &&
            (!phone.identity || phone.identity.seenAt <= seenAt)) {
            phone.identity = {interface: identity.interface, mac: identity.mac, seenAt};
        }
    }

    function readSnapshot(file, interfaceName) {
        try {
            const fd = fs.openSync(discoveryPath + file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
            try {
                const stat = fs.fstatSync(fd);
                if (!stat.isFile() || ![0, 13005].includes(stat.uid) || (stat.mode & 0o022) || stat.size > 4096) return;
                const data = JSON.parse(fs.readFileSync(fd, 'utf8'));
                if (!Array.isArray(data.devices) || data.devices.length > 16) return;
                if (interfaceName ? data.version !== 2 || data.interface !== interfaceName : data.version !== 1) return;
                for (const item of data.devices) {
                    if (item) observe(item.address, item.seenAt, interfaceName && {interface: interfaceName, mac: item.mac});
                }
            } finally { fs.closeSync(fd); }
        } catch (_) {}
    }

    function prune() {
        const expiry = Date.now() - presenceTime;
        for (const [address, seen] of sightings) {
            if (seen.seenAt < expiry) sightings.delete(address);
        }
    }

    function candidates() {
        readSnapshot('phones.json');
        for (const name of interfaces) readSnapshot('phones-' + name + '.json', name);
        prune();
        return Array.from(sightings.values()).filter(item => {
            try { endpoint(item.address); return true; } catch (_) { return false; }
        }).map(item => {
            const identity = identityForPhone(item);
            // Invalidate an already rendered button if DHCP reassigns the IP.
            if (item.listedIdentity && !sameIdentity(item.listedIdentity, identity)) {
                item.id = String(++nextId);
            }
            item.listedIdentity = identity;
            return item;
        });
    }

    function identityForPhone(phone) {
        if (!phone) return null;
        try {
            const peer = endpoint(phone.address);
            const identity = phone.identity;
            const neighbor = neighborIdentity(peer);
            // UDP discovery can arrive without a raw capture snapshot.
            if (!identity || Date.now() - identity.seenAt > presenceTime) return neighbor;
            if (peer.interface !== identity.interface || (neighbor && !sameIdentity(neighbor, identity))) return null;
            return {interface: identity.interface, mac: identity.mac};
        } catch (_) {
            return null;
        }
    }

    function identityFor(id) {
        return identityForPhone(candidates().find(phone => phone.id === id));
    }

    function findRemembered(preference) {
        const matches = candidates().filter(phone => sameIdentity(identityForPhone(phone), preference));
        return matches.length === 1 ? matches[0].id : undefined;
    }

    function remembered(identity) {
        return names ? names.recall(identity) : '';
    }

    // The model string and first video frame may arrive in either order. A
    // discovery packet, reused IP or previous label is never sufficient to save.
    function saveConnectedName(session, peer) {
        if (!names || session !== active || !session.received || !session.reportedName ||
            !session.verifiedPhone || !sameIdentity(neighborIdentity(peer), session.verifiedPhone)) return;
        const recent = sightings.get(peer.address);
        if (recent && !sameIdentity(identityForPhone(recent), session.verifiedPhone)) return;
        names.save(session.verifiedPhone, session.reportedName);
    }

    function firstVideo(session, peer, confirmed) {
        session.received = true;
        if (!names || !confirmed || (session.selectedPhone && !sameIdentity(session.selectedPhone, confirmed))) return;
        session.verifiedPhone = confirmed;
        saveConnectedName(session, peer);
    }

    function reportName(session, peer, value) {
        if (session !== active) return;
        const name = names ? names.cleanName(value) : value;
        if (!name) return;
        session.name = session.reportedName = name;
        if (options.onName) options.onName(name);
        saveConnectedName(session, peer);
    }

    function bridgeAvailable() {
        try { return fs.lstatSync(bridgePath).isSocket(); } catch (_) { return false; }
    }

    async function status() {
        if (active) return {state: active.received ? 'connected' : 'connecting',
            name: active.name || remembered(active.verifiedPhone || active.selectedPhone), canDisconnect: true,
            message: active.received ? '无线视频会话运行中' : active.message || '正在连接手机无线服务'};
        if (closed) return {state: 'unavailable'};
        listen();
        const nearby = candidates();
        const identities = nearby.map(item => item.listedIdentity);
        const phones = nearby.map((phone, index) => {
            const identity = identities[index];
            // A roaming device may briefly have two addresses. Don't put a
            // trusted label on either one until the ambiguity has cleared.
            const unique = identity && !identities.some((x, i) => i !== index && sameIdentity(x, identity));
            return {id: phone.id, canRemember: !!identity, name: (unique && remembered(identity)) ||
                (nearby.length === 1 ? 'CarLife 手机' : 'CarLife 手机 ' + (index + 1))};
        });
        const ready = bridgeAvailable();
        return {state: ready && phones.length ? 'available' : ready ? 'searching' : 'unavailable',
            name: phones.length === 1 ? phones[0].name : '',
            phones, canConnect: ready && phones.length > 0,
            message: !ready ? '无线投屏服务未启动' : errorMessage ||
                (phones.length ? '选择要连接的手机' : listenError ? '正在等待车机发现手机' : '请在同一 Wi-Fi 下打开手机上的 CarLife+')};

    }

    function finish(session, failed, reason) {
        if (active !== session) return;
        if (failed && options.onError) options.onError(Error(reason || "WIRELESS_SESSION_FAILED"));
        active = null;
        if (session.transport) session.transport.cancel();
        clearTimeout(session.launchTimer);
        clearInterval(session.touchPoll);
        if (session.beginReject) session.beginReject(Error('WIRELESS_SESSION_CLOSED'));
        clearInterval(session.statsPoll);
        if (session.prompts) for (const prompt of session.prompts) clearTimeout(prompt.timer);
        clearInterval(session.audioReadyPoll);
        if (session.bridge) session.bridge.destroy();
        if (session.onEnd) session.onEnd();
        if (options.onDone) options.onDone(failed);
        errorMessage = reason === 'FACTORY_CARLIFE_IN_USE' ? '原车 CarLife 正在使用，已停止无线连接' :
            reason === 'FIRST_FRAME_TIMEOUT' ? '手机未开始投屏，已结束等待；请确认手机无线连接和 Wi-Fi 后重试' :
            reason === 'PHONE_AUTH_REJECTED' ? '手机拒绝了本次连接认证，请检查手机提示后重试' :
            reason === 'Protocol version rejected' ? '手机 CarLife 协议版本不匹配，连接已结束' :
            reason === 'HOTSPOT_ARP_UNRESOLVED' ? '已发现手机，请让手机重新连接车机热点后再试' :
            reason === 'HOTSPOT_ARP_CONFLICT' || reason === 'PHONE_WIFI_IDENTITY_CHANGED' ?
                '手机的 Wi-Fi 地址已变化，请重新选择手机' :
            reason === 'HOTSPOT_ROUTE_UNAVAILABLE' || reason === 'HOTSPOT_ROUTE_TIMEOUT' ?
                '\u8f66\u673a\u70ed\u70b9\u8fde\u63a5\u672a\u5efa\u7acb\uff0c\u8bf7\u91cd\u65b0\u9009\u62e9\u624b\u673a' :
            reason === 'ECONNREFUSED' ? '手机未开放 CarLife 无线服务，请打开手机 CarLife+ 的无线连接后重试' :
            reason === 'ETIMEDOUT' || reason === 'EHOSTUNREACH' || reason === 'ENETUNREACH' ?
                '无法连接手机，请检查手机与车机的 Wi-Fi 连接' :
            failed === 'PLAYER_REJECTED_VIDEO' ? '车机播放器未能接收画面，已退出投屏' :
            failed ? '无线连接已中断，请检查手机应用和 Wi-Fi' : '';
    }

    function connect(id, request = {}) {
        if (closed || active) throw Error('WIRELESS_BUSY');
        if (!bridgeAvailable()) throw Error('BRIDGE_UNAVAILABLE');
        const phones = candidates();
        const chosen = id === undefined && phones.length === 1 ? phones[0] : phones.find(phone => phone.id === id);
        if (!chosen) throw Error('PHONE_NO_LONGER_AVAILABLE');
        const peer = endpoint(chosen.address);
        const currentIdentity = identityForPhone(chosen);
        if ((request.identity && !sameIdentity(currentIdentity, request.identity)) ||
            (chosen.listedIdentity && !sameIdentity(currentIdentity, chosen.listedIdentity)) ||
            (peer.interface === 'wlan_bridge' && chosen.identity &&
                Date.now() - chosen.identity.seenAt <= presenceTime && !currentIdentity)) {
            const error = Error('PHONE_WIFI_IDENTITY_CHANGED');
            error.userMessage = '手机的 Wi-Fi 地址已变化，请重新选择手机';
            throw error;
        }
        if (peer.interface === 'wlan_bridge' && currentIdentity) peer.discoveryMac = currentIdentity.mac;
        if (options.startTransport) return connectWorker(peer, chosen, request, currentIdentity);
        connectPeer(peer, chosen, currentIdentity);
    }

    function connectWorker(peer, chosen, request, selectedPhone) {
        errorMessage = '';
        const session = {name: chosen.name || '', selectedPhone, received: false, automatic: !!request.automatic, onEnd: request.onEnd};
        active = session;
        // Keep the Direct lease until this same deadline. The factory bridge
        // allows up to 26 s for TCP and a further 12 s for video negotiation.
        const budget = peer.transport === 'factory-p2p-bridge' ? 42000 : isDirectInterface(peer) ? 20000 : 30000;
        const firstFrameTimeout = Number.isInteger(options.firstFrameTimeout) && options.firstFrameTimeout > 0 ?
            options.firstFrameTimeout : budget;
        session.launchTimer = setTimeout(() => {
            if (active === session && !session.received) finish(session, true, session.lastError || 'FIRST_FRAME_TIMEOUT');
        }, firstFrameTimeout);
        try {
            session.transport = options.startTransport(peer, {
                progress: stage => {
                    if (active !== session || session.received) return;
                    if (stage === 'TCP channels ready') session.message = '已连到手机，正在协商投屏';
                    if (stage === 'protocol version matched') session.message = '协议版本匹配，正在读取手机信息';
                    if (stage === 'phone information received') session.message = '已读取手机信息，正在协商视频';
                    if (stage === 'video encoder initialized') session.message = '手机视频已准备，正在启动投屏';
                    if (stage === 'video start requested') session.message = '已请求手机画面，正在等待首帧';
                },
                mediaState: data => {
                    if (active === session && session.received && options.onMediaState) options.onMediaState(session, data);
                },
                error: code => {
                    if (active !== session) return;
                    session.lastError = code;
                    if (peer.interface !== 'wlan_bridge' || isDirectInterface(peer) ||
                        !['EHOSTUNREACH','ETIMEDOUT','ENETUNREACH','TCP_CHANNEL_TIMEOUT_0_OF_7'].includes(code)) return;
                    const state = neighborInfo(peer).state;
                    if (options.onError) options.onError(Error('Hotspot TCP ' + code + ', ARP ' + state));
                    if (state === 'incomplete') session.lastError = 'HOTSPOT_ARP_UNRESOLVED';
                },
                video: () => {
                    if (active !== session || session.received) return;
                    const confirmed = names || request.identity || request.rememberWifi ? neighborIdentity(peer) : null;
                    const expected = request.identity || (request.rememberWifi && chosen.identity);
                    if (expected && !sameIdentity(confirmed, expected)) {
                        if (request.automatic) return finish(session, true, 'PHONE_WIFI_IDENTITY_CHANGED');
                        if (options.onError) options.onError(Error('PHONE_WIFI_IDENTITY_UNCONFIRMED'));
                    } else if (request.onFirstFrame) {
                        Promise.resolve().then(() => request.onFirstFrame(() => active === session, session.bluetoothAddress, confirmed))
                            .catch(error => { if (options.onError) options.onError(error); });
                    }
                    session.since = Date.now();
                    firstVideo(session, peer, expected && !sameIdentity(confirmed, expected) ? null : confirmed);
                    clearTimeout(session.launchTimer);
                },
                name: name => reportName(session, peer, name),
                bluetoothAddress: address => {
                    if (active === session) session.bluetoothAddress = address;
                },
                done: failed => finish(session, failed, session.lastError),
                desktop: () => { if (active === session && options.onDesktop) options.onDesktop(); }
            });
        } catch (error) {
            finish(session, true);
            throw error;
        }
        return true;
    }

    function connectDirect(direct, request) {
        if (closed || active || !options.startTransport || !bridgeAvailable()) throw Error('WIRELESS_NOT_READY');
        if (!isDirectInterface(direct)) throw Error('INVALID_CARLIFE_P2P_INTERFACE');
        const peer = endpoint(direct.address, direct.interface);
        peer.transport = direct.transport;
        peer.pairedBluetoothAddress = direct.pairedBluetoothAddress;
        return connectWorker(peer, {address: peer.address, name: 'CarLife Wi-Fi Direct'}, request);
    }

    function connectPeer(peer, chosen, selectedPhone) {
        errorMessage = '';
        const bridge = net.createConnection(bridgePath);
        const session = {bridge, selectedPhone, name: chosen.name || '', received: false, transport: null, pending: ''};
        active = session;
        const pendingAudio = [];
        let previousMusicDiagnostic;
        let pendingPromptBytes = 0;
        let pendingControls = 0;
        let audioReady = false;

        function packet(command, data, timestamp) {
            const size = data ? data.length : 0;
            if (bridge.destroyed || session !== active ||
                size + (bridge.writableLength || bridge.bufferSize || 0) + 12 > limit) throw Error('BRIDGE_QUEUE_LIMIT');
            session.lastPacket = 'COMMAND_' + command + '_SIZE_' + size;
            session.packetCount = (session.packetCount || 0) + 1;
            if (session.packetCount <= 20) process.stderr.write('Wireless bridge TX ' + session.packetCount + ' command=' + command + ' size=' + size + '\n');
            const header = Buffer.alloc(12);
            header.writeUInt32BE(size, 0);
            header.writeUInt32BE(command, 4);
            header.writeUInt32BE(timestamp || 0, 8);
            bridge.write(header);
            if (data) return bridge.write(data);
        }

        // Navigation TTS and voice-assistant replies have independent OEM
        // channels. A missing End on either one can leave volume on prompts.
        const navigation = {init:0x40001, sample:0x40003, end:0x40002, name:'navigation'};
        const speech = {init:0x50002, sample:0x50003, end:0x50004, name:'voice'};
        session.prompts = [navigation, speech];
        function writeAudio(service, data, timestamp) {
            const tag = Buffer.alloc(4);
            tag.writeUInt32BE(service, 0);
            packet(5, Buffer.concat([tag, data]), timestamp);
        }

        function sendPrompt(prompt, service, data, timestamp) {
            if (service === prompt.init || service === prompt.end || service === 0x50006) {
                clearTimeout(prompt.timer);
                prompt.timer = null;
                if (prompt.open) writeAudio(service === 0x50006 ? service : prompt.end, Buffer.alloc(0), timestamp);
                prompt.open = false;
                prompt.format = service === prompt.init ? Buffer.from(data) : null;
                prompt.until = 0;
                return;
            }
            if (service !== prompt.sample || !prompt.format || !data.length) return;
            if (!prompt.open) {
                writeAudio(prompt.init, prompt.format, timestamp);
                prompt.open = true;
            }
            writeAudio(service, data, timestamp);
            // The session decoder only passes validated, 16-bit PCM formats.
            const bytesPerSecond = prompt.format.readUInt32BE(0) * prompt.format.readUInt32BE(4) * 2;
            const now = Date.now();
            prompt.until = Math.max(now, prompt.until) + 1000 * data.length / bytesPerSecond;
            clearTimeout(prompt.timer);
            const timer = prompt.timer = setTimeout(() => {
                if (session !== active || bridge.destroyed || prompt.timer !== timer) return;
                try {
                    clearTimeout(timer);
                    prompt.timer = null;
                    writeAudio(prompt.end, Buffer.alloc(0), 0);
                    prompt.open = false;
                    // Keep the format for delayed samples, until a real End or Interrupt.
                    if (options.onProgress) options.onProgress('Closed idle ' + prompt.name + ' audio');
                } catch (error) { finish(session, true, error.code || error.message); }
            }, Math.ceil(prompt.until - now) + 1800);
        }

        function sendAudio(service, data, timestamp, isSample) {
            if (bridge.destroyed || active !== session) return;
            if (!audioReady) {
                if (isSample) {
                    if (service === 0x30006 || pendingPromptBytes + data.length > 128 * 1024 || pendingAudio.length >= 128) return;
                    pendingPromptBytes += data.length;
                } else {
                    if (pendingControls >= 24) return;
                    pendingControls++;
                }
                pendingAudio.push({service, data: Buffer.from(data), timestamp, isSample, receivedAt: Date.now()});
                return;
            }
            // Video and PCM share this socket. Throttle the video producer instead
            // of discarding individual samples behind a large keyframe. The global
            // packet limit still bounds a permanently stalled bridge.
            if ((service >>> 16) === 4) return sendPrompt(navigation, service, data, timestamp);
            if ((service >>> 16) === 5) return sendPrompt(speech, service, data, timestamp);
            writeAudio(service, data, timestamp);
            if (service === 0x30006 && options.onStats && session.received && !session.musicProbed) {
                // Do not make first play wait for the regular 2.2 s metrics poll.
                session.musicProbed = true;
                packet(0);
            }
        }

        session.confirmMusicSource = () => {
            if (!audioReady || !session.received || session !== active || bridge.destroyed) return;
            try { writeAudio(0x3fffd, Buffer.alloc(0), 0); }
            catch (error) { finish(session, true, error.code || error.message); }
        };

        let projectionInfoReady = false;
        const pendingProjectionInfo = new Map();
        function sendProjectionInfo(service, record) {
            const tag = Buffer.alloc(4);
            tag.writeUInt32BE(service, 0);
            packet(6, Buffer.concat([tag, record]));
        }

        function initialize(hasAudioBridge, hasProjectionInfo) {
            if (options.beforeTransport) options.beforeTransport();
            let videoClock;
            let previous = -1;
            let videoPaused = false;
            session.transport = start(peer.local, peer.address, (data, timestamp, videoSocket) => {
                if (!videoClock) videoClock = process.hrtime();
                const elapsed = process.hrtime(videoClock);
                const ms = Math.floor(elapsed[0] * 1000 + elapsed[1] / 1000000);
                previous = Math.max(previous + 1, ms);
                const writable = packet(2, data, previous >>> 0);
                if (!writable && !videoPaused && (bridge.writableLength || bridge.bufferSize || 0) >= 256 * 1024) {
                    videoPaused = true;
                    videoSocket.pause();
                    bridge.once('drain', () => {
                        videoPaused = false;
                        if (active === session && !bridge.destroyed && !videoSocket.destroyed) videoSocket.resume();
                    });
                }
                if (!session.received && session === active) {
                    if (options.onVideo) options.onVideo();
                    firstVideo(session, peer, names && neighborIdentity(peer));
                }
            }, size => new Promise((resolve, reject) => {
                session.beginReject = reject;
                const dimensions = Buffer.alloc(8);
                dimensions.writeUInt32BE(size.width, 0);
                dimensions.writeUInt32BE(size.height, 4);
                packet(1, dimensions);
                if (hasAudioBridge) {
                    const start = Date.now();
                    packet(0);
                    session.audioReadyPoll = setInterval(() => {
                        if (Date.now() - start >= 4500 || active !== session) return clearInterval(session.audioReadyPoll);
                        try { packet(0); } catch (error) { finish(session, true, error.code || error.message); }
                    }, 100);
                }
                session.launchTimer = setTimeout(() => {
                    session.beginReject = null;
                    resolve();
                }, 1500);
            }), sendTouch => {
                session.sendTouch = sendTouch;
                session.touchPoll = setInterval(() => {
                    if (!session.received || session.waitingTouch) return;
                    try { packet(4); session.waitingTouch = true; }
                    catch (_) { finish(session, true); }
                }, 35);
            }, ({name, bluetoothAddress}) => {
                if (bluetoothAddress && options.onBluetoothAddress) options.onBluetoothAddress(bluetoothAddress);
                reportName(session, peer, name);
            }, () => { if (session === active && options.onDesktop) options.onDesktop(); }, options.onCommand,
            sendKey => { session.sendKey = sendKey; }, hasAudioBridge ? sendAudio : undefined, {
                factoryBridge: peer.transport === 'factory-p2p-bridge', onProgress: options.onProgress,
                onRouteRecovery: hasAudioBridge ? () => sendAudio(0x3fffe, Buffer.alloc(0), 0) : undefined,
                onProjectionInfo: hasProjectionInfo ? (service, body) => {
                    if (active !== session) return;
                    if (projectionInfoReady) return sendProjectionInfo(service, body);
                    if (service === 0x10035) pendingProjectionInfo.delete(0x10036);
                    if (service === 0x10026) {
                        const turn = pendingProjectionInfo.get(0x10030);
                        pendingProjectionInfo.delete(0x10030);
                        pendingProjectionInfo.set(service, body);
                        if (turn && body.readUInt32BE(0) === 1) pendingProjectionInfo.set(0x10030, turn);
                        return;
                    }
                    pendingProjectionInfo.set(service, body);
                } : undefined,
                pairedBluetoothAddress: peer.pairedBluetoothAddress
            });
            session.transport.done.then(error => {
                if (options.onAudioReceived) options.onAudioReceived(session.transport.audio);
                finish(session, !!error, error && (error.code || error.message));
            });
            if (options.onStats || hasAudioBridge) session.statsPoll = setInterval(() => {
                if (!session.received || session !== active) return;
                try { packet(0); } catch (error) { finish(session, true, error.code || error.message); }
            }, 2200);
        }

        bridge.setTimeout(3000);
        bridge.on('error', error => finish(session, true, 'BRIDGE_ERROR_' + (error.code || 'UNKNOWN')));
        bridge.on('close', () => finish(session, true, 'BRIDGE_CLOSED'));
        bridge.on('timeout', () => finish(session, true, 'BRIDGE_TIMEOUT'));
        bridge.once('connect', () => {
            try { packet(0); } catch (error) { finish(session, true, error.code || error.message); }
        });
        bridge.on('data', chunk => {
            try {
                session.pending += chunk.toString('utf8');
                // One stream read can contain several complete status and input
                // lines. Limit each individual line, including a partial tail.
                let index;
                while ((index = session.pending.indexOf('\n')) >= 0) {
                    if (index > 4096) throw Error('BRIDGE_RESPONSE_LIMIT');
                    const value = JSON.parse(session.pending.slice(0, index));
                    session.pending = session.pending.slice(index + 1);
                    if (value.error !== undefined) throw Error('BRIDGE_REJECTED_' + String(value.error).replace(/[^A-Za-z0-9_]/g, '_').slice(0,48) + '_' + session.lastPacket);
                    if (value.factoryActive === true) throw Error('FACTORY_CARLIFE_IN_USE');
                    if (Array.isArray(value.touch)) {
                        session.waitingTouch = false;
                        if (options.onInput && (value.touch.length || (Array.isArray(value.keys) && value.keys.length)))
                            options.onInput();
                        if (session.sendTouch) for (const event of value.touch) session.sendTouch(...event);
                        if (session.sendKey && Array.isArray(value.keys) && value.keys.length <= 64) {
                            for (const code of value.keys) session.sendKey(code);
                        }
                        continue;
                    }
                    if (!session.transport) {
                        if (!value.listenerCaptured || !value.handlerCaptured || value.active) throw Error('BRIDGE_BUSY');
                        bridge.setTimeout(0);
                        initialize(value.audioBridge === 1, value.projectionInfoBridge === 1);
                    } else {
                        if (!projectionInfoReady && value.projectionInfoBridge === 1 && value.nativeReady === true && value.active === true) {
                            projectionInfoReady = true;
                            for (const [service, record] of pendingProjectionInfo) sendProjectionInfo(service, record);
                            pendingProjectionInfo.clear();
                        }
                        if (!audioReady && value.audioBridge === 1 && value.nativeReady === true && value.active === true) {
                            audioReady = true;
                            clearInterval(session.audioReadyPoll);
                            const cutoff = Date.now() - 3000;
                            for (const event of pendingAudio.splice(0)) {
                                if (!event.isSample || event.receivedAt >= cutoff) {
                                    sendAudio(event.service, event.data, event.timestamp, event.isSample);
                                }
                            }
                        }
                        if (options.onStats && session.received && Number.isSafeInteger(value.accepted)) {
                            options.onStats(value, session.transport.audio);
                            if (options.onProgress && Number.isSafeInteger(value.musicLastControl)) {
                                const detail = "music bridge control=0x" + value.musicLastControl.toString(16) +
                                    " drop=" + value.musicLastDrop + " paused=" + value.musicPaused +
                                    " announced=" + value.musicAnnounced + " configured=" + value.musicConfigured +
                                    " focus=" + value.musicFocusRequested + " route=" + value.musicRouteState +
                                    " oem=" + value.oemMusicRouteState + " owned=" + value.musicRouteOwned +
                                    " service=" + value.oemAudioService + " manager=" + value.oemAudioManager;
                                if (detail !== previousMusicDiagnostic) {
                                    previousMusicDiagnostic = detail;
                                    options.onProgress(detail);
                                }
                            }
                        }
                    }
                }
                if (session.pending.length > 4096) throw Error('BRIDGE_RESPONSE_LIMIT');
            } catch (error) { finish(session, true, error.code || error.message); }
        });
    }

    function setMusicMuted(muted) {
        return !!(active && active.transport && active.transport.setMusicMuted(muted));
    }

    function disconnect() {
        if (active) finish(active, false);
    }

    function mediaSession() { return active && active.received ? active : null; }
    function pendingSession() { return active && !active.received ? active : null; }
    function resumeAfterSwitch() {
        if (active && active.received && active.sendKey) active.sendKey(0x1f);
    }
    return {resumeAfterSwitch, pendingSession, mediaSession, status, connect, connectDirect, disconnect, identityFor, findRemembered, setMusicMuted,
    confirmMusicSource() {
        if (active && active.confirmMusicSource) active.confirmMusicSource();
    }, connectKnown(peer) {
        if (closed || active || !options.beforeTransport) throw Error('WIRELESS_NOT_READY');
        const validated = endpoint(peer.address, peer.interface);
        if (peer.local !== validated.local) throw Error('PHONE_ROUTE_CHANGED');
        validated.transport = peer.transport;
        validated.pairedBluetoothAddress = peer.pairedBluetoothAddress;
        connectPeer(validated, {address: validated.address});
    }, close() {
        closed = true; disconnect();
        if (socket) { try { socket.close(); } catch (_) {} socket = null; }
        sightings.clear();
    }};
}

module.exports = {create, isDirectInterface};
