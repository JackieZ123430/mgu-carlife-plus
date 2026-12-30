'use strict';
const net = require('net');
const ports = [7240, 8240, 9240, 9241, 9242, 9340, 9440];
const audioChannels = {
    2: {name: 'music', init: 0x30001, data: 0x30006, encoded: 0x30007, state: [0x30002, 0x30003, 0x30004]},
    3: {name: 'navigation', init: 0x40001, data: 0x40003, state: [0x40002]},
    4: {name: 'speech', init: 0x50002, data: 0x50003, state: [0x50004, 0x50006]}
};

function protobufFields(payload, accept) {
    let offset = 0;
    function varint() {
        let value = 0;
        for (let shift = 0; shift <= 28 && offset < payload.length; shift += 7) {
            const next = payload[offset++];
            value += (next & 127) * Math.pow(2, shift);
            if (!(next & 128) && value <= 0xffffffff) return value;
        }
        throw Error('Invalid CarLife audio metadata');
    }
    try {
        while (offset < payload.length) {
            const tag = varint();
            const field = Math.floor(tag / 8);
            if (!field) return false;
            switch (tag % 8) {
            case 0:
                accept(field, varint());
                break;
            case 2: {
                const length = varint();
                if (length > payload.length - offset) return false;
                accept(field, payload.slice(offset, offset + length));
                offset += length;
                break;
            }
            default:
                return false;
            }
        }
    } catch (_) { return false; }
    return true;
}


// CarLife command messages are decoded here into fixed native bridge records.
function projectionInfo(service, payload) {
    if (![0x10030, 0x10035, 0x10036].includes(service) || !payload.length || payload.length > 65535) return null;
    const fields = [];
    if (!protobufFields(payload, (field, value) => { fields[field] = value; })) return null;
    function number(field) {
        const n = fields[field];
        return Number.isInteger(n) && n <= 0x7fffffff ? n : 0;
    }
    function word(value) {
        const out = Buffer.alloc(4);
        out.writeUInt32BE(value, 0);
        return out;
    }
    function item(field, binary) {
        let value = fields[field];
        if (!Buffer.isBuffer(value) || (!binary && (value.length > 4096 || value.includes(0) ||
            !Buffer.from(value.toString('utf8'), 'utf8').equals(value)))) value = Buffer.alloc(0);
        if (service === 0x10035 && field === 8 && !/^[A-Za-z0-9_-]{1,128}$/.test(value.toString('utf8')))
            value = Buffer.alloc(0);
        if (binary && value.length) {
            const png = value.length >= 8 && value.slice(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
            const jpeg = value.length >= 3 && value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff;
            if (!png && !jpeg) value = Buffer.alloc(0);
        }
        return Buffer.concat([word(value.length), value, Buffer.alloc(1)]);
    }
    if (service === 0x10036) return Number.isInteger(fields[1]) && fields[1] <= 0x7fffffff ? word(fields[1]) : null;
    if (service === 0x10035) {
        if (![2, 3, 4].some(field => Buffer.isBuffer(fields[field]))) return null;
        return Buffer.concat([item(1), item(2), item(3), item(4), item(5, true), item(8),
            word(number(6)), word(number(7)), word(number(9))]);
    }
    if (!Number.isInteger(fields[1]) || !Number.isInteger(fields[2])) return null;
    return Buffer.concat([word(number(1)), word(number(2)), word(number(4)), word(number(5)), item(3), item(7, true)]);
}

function audioFormat(payload) {
    if (payload.length > 64) return;
    const values = {};
    if (!protobufFields(payload, (field, value) => { values[field] = value; })) return;
    const [rate, channels, bits] = [values[1], values[2], values[3]];
    if (![8000, 16000, 24000, 32000, 44100, 48000].includes(rate) || ![1, 2].includes(channels) || bits !== 16) return;
    const init = Buffer.alloc(12);
    init.writeUInt32BE(rate, 0);
    init.writeUInt32BE(channels, 4);
    init.writeUInt32BE(bits, 8);
    return init;
}

function moduleActive(payload, moduleId) {
    if (payload.length > 1024) return;
    let expected;
    let count = 0;
    let state;
    let invalid = false;
    if (!protobufFields(payload, (field, value) => {
        if (field === 1) expected = value;
        if (field !== 2) return;
        count++;
        const item = {};
        if (!Buffer.isBuffer(value) || !protobufFields(value, (key, data) => { item[key] = data; })) {
            invalid = true;
        } else if (item[1] === moduleId) {
            if (state !== undefined || (item[2] !== 0 && item[2] !== 1)) invalid = true;
            state = item[2];
        }
    }) || invalid || expected !== count || state === undefined) return;
    const status = Buffer.alloc(4);
    status.writeUInt32BE(state, 0);
    return status;
}

function varint(value) {
    const bytes = [];
    do {
        const next = value % 128;
        value = Math.floor(value / 128);
        bytes.push(next | (value ? 128 : 0));
    } while (value);
    return Buffer.from(bytes);
}

function integer(field, value) {
    return Buffer.concat([varint(field * 8), varint(value)]);
}

function lengthField(field, value) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([varint(field * 8 + 2), varint(bytes.length), bytes]);
}

const pcmFeatures = Buffer.concat([integer(1, 2), ...['AUDIO_TRANSMISSION_MODE', 'AAC_SUPPORT'].map(key =>
    lengthField(2, Buffer.concat([lengthField(1, key), integer(2, 0)]))), integer(3, 0)]);

function phoneInfo(payload, pairedBluetoothAddress) {
    const strings = {};
    let cursor = 0;
    function varint() {
        let value = 0;
        for (let shift = 0; cursor < payload.length && shift < 35; shift += 7) {
            const next = payload[cursor++];
            value += (next & 127) * Math.pow(2, shift);
            if (!(next & 128)) return value;
        }
        throw Error('INVALID_DEVICE_INFO');
    }
    try {
        while (cursor < payload.length) {
            const tag = varint();
            if (tag % 8 === 0) { varint(); continue; }
            if (tag % 8 !== 2) break;
            const length = varint();
            if (length > payload.length - cursor) break;
            const field = Math.floor(tag / 8);
            if ((field === 13 || field === 14 || field === 23) && length > 0 && length <= 64) {
                const value = payload.toString('utf8', cursor, cursor + length);
                if (field === 23) {
                    const address = value.trim().toUpperCase();
                    if (/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(address) &&
                        !['00:00:00:00:00:00', '02:00:00:00:00:00', 'FF:FF:FF:FF:FF:FF'].includes(address)) {
                        strings[23] = address;
                    }
                } else if (!/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffd]/.test(value)) {
                    strings[field] = value.trim();
                }
            }
            cursor += length;
        }
    } catch (_) {}
    if (pairedBluetoothAddress && strings[23] && strings[23] !== pairedBluetoothAddress.toUpperCase()) {
        throw Error('CARLIFE_BLUETOOTH_PEER_MISMATCH');
    }
    const model = strings[14] || '';
    const brand = strings[13] || '';
    const prefixed = model.toLowerCase().indexOf(brand.toLowerCase() + ' ') === 0;
    return {name: model && brand && !prefixed ? brand + ' ' + model : model,
        bluetoothAddress: strings[23]};
}

function start(localAddress, peerAddress, videoSink, prepareVideo, attachTouch, onPhoneInfo, onDesktop,
               onCommand, attachKey, audioSink, {factoryBridge, onProgress, pairedBluetoothAddress, onProjectionInfo, onRouteRecovery} = {}) {
    let cancel;
    let setMusicMuted = () => false;
    const audio = {};
    for (const channel of Object.values(audioChannels)) audio[channel.name] = {packets: 0, bytes: 0};
    audio.encodedMusic = {packets: 0, bytes: 0};
    const done = new Promise(resolve => {
        const requested = {width: 1920, height: 720};
        const sockets = [];
        const buffers = ports.map(() => Buffer.alloc(0));
        let finished = false;
        let configured = false;
        let connectedChannels = 0;
        let heartbeat = null;
        let lastVideo = 0;
        let lastMusic = 0;
        let pausedByMute = false;
        // CarLife+ can send Stop and Init back-to-back when it starts a new PCM
        // stream. Releasing the BMW route in the middle sends a Pause to the phone.
        const streamRestartWindow = 85;
        let pendingMusicStop;
        let pendingMusicInactive;
        let musicModuleActive;
        let navigationModuleActive;
        let connectedAt = 0;
        const startedAt = Date.now();
        const watchdog = setInterval(() => {
            const elapsed = Date.now() - (lastVideo || (factoryBridge && connectedAt) || startedAt);
            const limit = factoryBridge && !connectedAt ? 26000 : 12000;
            if (elapsed <= limit) return;
            const reason = lastVideo ? 'VIDEO_TIMEOUT' : connectedAt ? 'FIRST_VIDEO_TIMEOUT' :
                'TCP_CHANNEL_TIMEOUT_' + connectedChannels + '_OF_' + ports.length;
            finish(new Error(reason));
        }, 1000);
        cancel = () => finish();

        function finish(error) {
            if (finished) return;
            finished = true;
            clearInterval(watchdog);
            if (heartbeat) clearInterval(heartbeat);
            clearTimeout(pendingMusicStop);
            clearTimeout(pendingMusicInactive);
            for (const socket of sockets) socket.destroy();
            resolve(error || null);
        }

        function send(index, service, payload = Buffer.alloc(0)) {
            const short = index === 0 || index === 5;
            const header = Buffer.alloc(short ? 8 : 12);
            if (short) header.writeUInt16BE(payload.length, 0);
            else header.writeUInt32BE(payload.length, 0);
            header.writeUInt32BE(service, short ? 4 : 8);
            sockets[index].write(Buffer.concat([header, payload]));
        }

        setMusicMuted = muted => {
            if (finished || !lastVideo) return false;
            if (muted) {
                if (pausedByMute || !lastMusic || Date.now() - lastMusic > 1500) return false;
                send(5, 0x68008, integer(1, 0x20));
                pausedByMute = true;
                lastMusic = 0;
            } else {
                if (!pausedByMute) return false;
                pausedByMute = false;
                send(5, 0x68008, integer(1, 0x1f));
                if (audioSink && onRouteRecovery) onRouteRecovery();
            }
            return true;
        };

        function forwardMusicStop(timestamp) {
            clearTimeout(pendingMusicStop);
            pendingMusicStop = undefined;
            lastMusic = 0;
            audioSink(0x30002, Buffer.alloc(0), timestamp);
        }

        function forwardMusicModule(status) {
            musicModuleActive = status.readUInt32BE(0) !== 0;
            audioSink(0x10026, status, 0);
        }

        function message(index, service, payload, timestamp) {
            if (index === 2 && (service === 0x30006 || service === 0x30007) && payload.length && !pendingMusicStop) {
                lastMusic = Date.now();
            }
            if (index === 2 && service === 0x30003) lastMusic = 0;
            if (!audioSink && index === 2 && service === 0x30002) lastMusic = 0;
            if (index === 1 && service === 0x20001 && configured && payload.length > 0) {
                lastVideo = Date.now();
                videoSink(payload, timestamp, sockets[index]);
            }
            const channel = audioChannels[index];
            if (channel) {
                if (service === channel.data && payload.length) {
                    const stats = audio[channel.name];
                    stats.packets++;
                    stats.bytes += payload.length;
                    if (audioSink && payload.length <= 128 * 1024 && (index !== 2 || !pendingMusicStop))
                        audioSink(service, payload, timestamp, true);
                } else if (service === channel.encoded && payload.length) {
                    audio.encodedMusic.packets++;
                    audio.encodedMusic.bytes += payload.length;
                } else if (audioSink && service === channel.init) {
                    const init = audioFormat(payload);
                    if (onProgress) onProgress(channel.name + ' audio format ' + (init ? 'received' : 'unrecognized'));
                    if (init) {
                        Object.assign(audio[channel.name], {rate: init.readUInt32BE(0),
                            channels: init.readUInt32BE(4), bits: init.readUInt32BE(8)});
                        if (index === 2 && pendingMusicStop) {
                            clearTimeout(pendingMusicStop);
                            pendingMusicStop = undefined;
                            if (onProgress) onProgress("music stream restarted without releasing the route");
                        }
                        audioSink(service, init, timestamp);
                    }
                } else if (audioSink && !payload.length && channel.state.includes(service)) {
                    if (index === 2 && onProgress) onProgress("music stream control 0x" + service.toString(16));
                    if (index === 2 && service === 0x30002) {
                        if (!pendingMusicStop)
                            pendingMusicStop = setTimeout(() => forwardMusicStop(timestamp), streamRestartWindow);
                    } else {
                        if (index === 2 && pendingMusicStop) forwardMusicStop(timestamp);
                        audioSink(service, payload, timestamp);
                    }
                }
            }
            if (index !== 0) return;
            if (onCommand) onCommand(service);
            if (onProjectionInfo || service === 0x10036) {
                const info = projectionInfo(service, payload);
                if (info && service === 0x10036) audio.music.position = info.readUInt32BE(0);
                if (info && onProjectionInfo) onProjectionInfo(service, info);
                if (service === 0x10026) {
                    const navigation = moduleActive(payload, 2);
                    if (navigation) {
                        const active = navigation.readUInt32BE(0);
                        if (active !== navigationModuleActive) {
                            navigationModuleActive = active;
                            onProjectionInfo(service, navigation);
                        }
                    }
                }
            }
            if (audioSink && service === 0x10026) {
                const status = moduleActive(payload, 3);
                if (onProgress && status) onProgress('music module ' + (status.readUInt32BE(0) ? 'active' : 'inactive'));
                if (status) {
                    const active = status.readUInt32BE(0);
                    if (active === 0 && musicModuleActive) {
                        if (!pendingMusicInactive) pendingMusicInactive = setTimeout(() => {
                            pendingMusicInactive = undefined;
                            forwardMusicModule(status);
                        }, streamRestartWindow);
                    } else {
                        clearTimeout(pendingMusicInactive);
                        pendingMusicInactive = undefined;
                        if (active !== Number(musicModuleActive)) forwardMusicModule(status);
                    }
                }
            }
            if ((service === 0x10021 || service === 0x1001c) && onDesktop) onDesktop();
            if (service === 0x10002) {
                const matched = payload.length >= 2 &&
                    payload[0] === 8 && payload[1] === 1;
                if (!matched) return finish(new Error('Protocol version rejected'));
                if (onProgress) onProgress('protocol version matched');
                send(0, 0x18027, Buffer.concat([
                    lengthField(1, 'p18-wireless-development'), lengthField(2, '0.1.0'),
                    integer(3, 1), lengthField(4, '20970002'), integer(5, 1),
                    integer(6, 0), integer(7, 0)
                ]));
                if (!heartbeat) heartbeat = setInterval(() => send(1, 0x20002), 1000);
            }
            if (service === 0x10051) {
                send(0, 0x18052, pcmFeatures);
            }
            if (service === 0x10004) {
                if (onProgress) onProgress('phone information received');
                const identity = phoneInfo(payload, pairedBluetoothAddress);
                if (onPhoneInfo) onPhoneInfo(identity);
                if (pairedBluetoothAddress && !identity.bluetoothAddress && onProgress) {
                    onProgress('phone Bluetooth address unavailable');
                }
                send(0, 0x18003, Buffer.concat([
                    lengthField(1, 'Linux'), lengthField(4, 'BMW'), lengthField(5, 'x86_64'),
                    lengthField(10, 'MGU'), lengthField(13, 'Harman'), lengthField(14, 'P18'),
                    lengthField(24, 'V3.34.0_ML')
                ]));
                send(0, 0x18007, Buffer.concat([
                    integer(1, requested.width), integer(2, requested.height), integer(3, 30)
                ]));
            }
            if (service === 0x10008 && !configured) {
                if (onProgress) onProgress('video encoder initialized');
                configured = true;
                const dimensions = Object.assign({}, requested);
                let cursor = 0;
                while (cursor < payload.length) {
                    const tag = payload[cursor++];
                    if (tag !== 8 && tag !== 16 && tag !== 24) break;
                    let value = 0;
                    for (let shift = 0; cursor < payload.length && shift < 28; shift += 7) {
                        const part = payload[cursor++];
                        value += (part & 127) * Math.pow(2, shift);
                        if (!(part & 128)) break;
                    }
                    if (tag === 8 && value >= 640 && value <= 4096) dimensions.width = value;
                    if (tag === 16 && value >= 360 && value <= 2160) dimensions.height = value;
                }
                if (attachTouch) attachTouch((action, x, y) => {
                    if (finished || !lastVideo || ![0, 1, 2].includes(action) ||
                        !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) return;
                    x = Math.min(dimensions.width - 1, Math.floor(x * dimensions.width / 1920));
                    y = Math.min(dimensions.height - 1, Math.floor(y * dimensions.height / 720));
                    send(5, 0x68001, Buffer.concat([integer(1, action), integer(2, x), integer(3, y)]));
                });
                if (attachKey) attachKey(code => {
                    if (finished || !lastVideo || !Number.isInteger(code) || code < 1 || code > 255) return;
                    if (onProgress && (code === 0x1f || code === 0x20))
                        onProgress("factory media key 0x" + code.toString(16));
                    send(5, 0x68008, integer(1, code));
                });
                Promise.resolve().then(() => prepareVideo(dimensions)).then(() => {
                    if (finished) return;
                    send(0, 0x18009);
                    if (onProgress) onProgress('video start requested');
                    // The stock Android CarLife client expects subscriptions for HUD and music.
                    if (onProjectionInfo) send(0, 0x18045, Buffer.concat([integer(1, 2),
                        lengthField(2, integer(1, 0)), lengthField(2, integer(1, 2))]));
                }).catch(finish);
            }
            if (service === 0x1004b) {
                if (payload.length < 2 || payload[0] !== 8 || payload[1] !== 1) {
                    return finish(new Error('PHONE_AUTH_REJECTED'));
                }
                send(0, 0x1804c);
            }
        }

        function receive(index, chunk) {
            const short = index === 0 || index === 5;
            const size = short ? 8 : 12;
            if (buffers[index].length + chunk.length > 8 * 1024 * 1024) {
                finish(new Error('Channel buffer limit'));
                return;
            }
            buffers[index] = Buffer.concat([buffers[index], chunk]);
            while (!finished && buffers[index].length >= size) {
                const data = buffers[index];
                const length = short ? data.readUInt16BE(0) : data.readUInt32BE(0);
                if (length > 8 * 1024 * 1024 - size) return finish(new Error('Packet limit'));
                if (data.length < size + length) return;
                const service = data.readUInt32BE(short ? 4 : 8);
                buffers[index] = data.slice(size + length);
                message(index, service, data.slice(size, size + length),short?0:data.readUInt32BE(4));
            }
        }

        for (let index = 0; index < ports.length; index++) {
            const socket = net.createConnection({
                host: peerAddress, localAddress, port: ports[index]
            });
            sockets.push(socket);
            socket.on('error', error => finish(error));
            socket.on('close', () => finish(new Error('Peer closed channel ' + (index + 1))));
            socket.on('data', chunk => {
                try { receive(index, chunk); } catch (error) { finish(error); }
            });
            socket.once('connect', () => {
                connectedChannels++;
                if (connectedChannels === ports.length) {
                    connectedAt = Date.now();
                    if (onProgress) onProgress('TCP channels ready');
                    send(0, 0x18001, Buffer.from([8, 1, 16, 1]));
                }
            });
        }
    });
    return {done, audio, cancel: () => cancel(), setMusicMuted: muted => setMusicMuted(muted)};
}
module.exports = {start, phoneInfo, projectionInfo};
