'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const {execFile, spawn} = require('child_process');
const {startAppSocket} = require('./app-socket');
const {create: makeWireless, isDirectInterface} = require('./carlife-wireless');
const {create: makeBackend} = require('./carlife-backend');
const {create: makeAutomatic, interfaces} = require('./carlife-auto-reconnect');
const {startTransport} = require('./wireless-worker');
const {start: startDirectHandoff} = require('./carlife-direct-handoff');

const runtime = '/run/owner-carlife-wireless';
const discoveryDir = path.join(runtime, 'discovery');
const bridge = path.join(runtime, 'bridge.sock');
const projectionUid = 13005;
const packageFiles = __dirname;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function log(error) {
    process.stderr.write(new Date().toISOString() + ' ' + (error && error.message || error) + '\n');
}

function trustedDir(folder, uid, gid, mode) {
    try { fs.mkdirSync(folder, mode); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(folder);
    if (!stat.isDirectory() || ![0, uid].includes(stat.uid)) throw Error('Unexpected runtime directory');
    fs.chownSync(folder, uid, gid);
    fs.chmodSync(folder, mode);
}

function prepareRuntime() {
    trustedDir(runtime, 0, projectionUid, 0o770);
    trustedDir(discoveryDir, projectionUid, projectionUid, 0o700);
    // systemd runs this before starting a new CarLife process, after the old cgroup is gone.
    try {
        const old = fs.lstatSync(bridge);
        if (!old.isSocket() || old.uid !== projectionUid) throw Error('Unexpected bridge path');
        fs.unlinkSync(bridge);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const interruptedSnapshot = path.join(discoveryDir, 'phones.json.new');
    try {
        const stat = fs.lstatSync(interruptedSnapshot);
        if (!stat.isFile() || stat.uid !== projectionUid) throw Error('Unexpected discovery snapshot');
        fs.unlinkSync(interruptedSnapshot);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function bridgeStatus(retireGeneration = 0) {
    return new Promise(resolve => {
        const socket = net.createConnection(bridge);
        let data = '';
        function finish(ok) {
            socket.destroy();
            resolve(ok);
        }
        socket.setTimeout(1200);
        socket.on('error', () => finish(false));
        socket.on('timeout', () => finish(false));
        socket.on('close', () => finish(false));
        socket.once('connect', () => {
            const header = Buffer.alloc(12);
            if (retireGeneration) {
                header.writeUInt32BE(7, 4);
                header.writeUInt32BE(retireGeneration, 8);
            }
            socket.write(header);
        });
        socket.on('data', chunk => {
            data += chunk.toString('utf8');
            if (data.length > 2048) return finish(false);
            if (data.indexOf('\n') === -1) return;
            try {
                finish(JSON.parse(data.split('\n')[0]));
            } catch (_) { finish(false); }
        });
    });
}

async function statusProbe(requireMedia = false) {
    const result = await bridgeStatus();
    return !!result && result.listenerCaptured === true && result.handlerCaptured === true && result.active === false &&
        (!requireMedia || (result.audioBridge === 1 && result.projectionInfoBridge === 1));
}

function wifiNetwork(name) {
    for (const adapter of os.networkInterfaces()[name] || []) {
        if (adapter.family !== 'IPv4' || !net.isIPv4(adapter.address) || !net.isIPv4(adapter.netmask)) continue;
        const mask = adapter.netmask.split('.').map(Number);
        const binary = mask.map(value => ('00000000' + value.toString(2)).slice(-8)).join('');
        if (!/^1{16,29}0+$/.test(binary) || adapter.address.indexOf('169.254.') === 0) continue;
        const subnet = adapter.address.split('.').map((octet, index) => Number(octet) & mask[index]).join('.');
        return subnet + '/' + binary.indexOf('0');
    }
    return null;
}

function startDiscovery(interfaceName) {
    const snapshot = path.join(discoveryDir, 'phones-' + interfaceName + '.json');
    let child;
    let binding = null;
    let closing = false;
    function refresh() {
        if (closing) return;
        const network = wifiNetwork(interfaceName);
        if (child && network === binding) return;
        if (child) {
            child.kill('SIGTERM');
            return;
        }
        try {
            if (network !== binding && fs.existsSync(snapshot)) fs.unlinkSync(snapshot);
            fs.unlinkSync(snapshot + '.new');
        } catch (error) { if (error.code !== 'ENOENT') return log(error); }
        binding = network;
        if (!network) return;
        child = spawn('/var/opt/mgu-python/current/bin/python3', [
            path.join(packageFiles, 'carlife-discovery-capture.py'), interfaceName, network,
            snapshot, '--seconds', '120', '--uid', String(projectionUid)
        ], {stdio: ['ignore', 'ignore', 'inherit']});
        child.on('error', log);
        child.on('close', () => { child = null; });
    }
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
        closing = true;
        clearInterval(timer);
        if (child) child.kill('SIGTERM');
    };
}

// Wireless CarLife requests radio power after a manual selection or saved opt-in.
function wakeWirelessWifi() {
    return new Promise(resolve => {
        let finished = false;
        let timer;
        const child = spawn('/usr/bin/busctl', ['--timeout=6', 'call', 'net.connman',
            '/net/connman/technology/wifi', 'net.connman.Technology',
            'SetProperty', 'sv', 'Powered', 'b', 'true'], {stdio: 'ignore'});
        function done(ok) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            log(ok ? 'Wireless Wi-Fi power request completed' : 'Wireless Wi-Fi power request unavailable');
            resolve(ok);
        }
        child.once('error', () => done(false));
        child.once('exit', code => done(code === 0));
        timer = setTimeout(() => { child.kill('SIGTERM'); done(false); }, 7500);
    });
}

function prepareDirectConnection(backend, cleanup) {
    let config;
    try {
        const file = path.join(packageFiles, 'carlife-p2p.json');
        const details = fs.lstatSync(file);
        if (!details.isFile() || details.uid !== 0 || (details.mode & 0o022) || details.size > 1024) {
            throw Error('Invalid CarLife Wi-Fi Direct configuration file');
        }
        config = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!config.enabled) return undefined;
        if ((config.phone && !/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(config.phone)) ||
            !/^[a-zA-Z0-9_.-]{1,15}$/.test(config.control) ||
            (config.group && !/^p2p[-a-z0-9]{1,12}$/.test(config.group)) ||
            config.group === config.control || (config.name !== undefined && typeof config.name !== 'string') ||
            (config.requireFactoryBridge !== undefined && typeof config.requireFactoryBridge !== 'boolean') ||
            (config.requireFactoryBridge && (config.group || config.p2pPeer)) ||
            ![0, 1].includes(config.frequency) || (config.p2pPeer !== undefined &&
            !/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(config.p2pPeer))) {
            throw Error('Invalid CarLife Wi-Fi Direct configuration');
        }
    } catch (error) {
        if (error.code !== 'ENOENT') log(error);
        return undefined;
    }

    let child;
    let pendingHandoff;
    let wakeAdapterOnFirstAttempt = !!config.requireFactoryBridge;
    let waitingForPairing = false;
    cleanup.push(() => {
        if (child) child.kill('SIGTERM');
        if (pendingHandoff) pendingHandoff.release();
    });
    function runHelper(script, arguments_, timeout) {
        const args = [path.join(packageFiles, script), ...arguments_];
        return new Promise((resolve, reject) => {
            child = execFile('/var/opt/mgu-python/current/bin/python3', args,
            {timeout, maxBuffer: 4096}, (error, stdout, stderr) => {
                child = undefined;
                const messages = stderr.trim().split('\n').filter(Boolean);
                const failure = error ? messages.pop() : undefined;
                messages.forEach(log);
                if (error) return reject(Error(failure || 'CARLIFE_P2P_HELPER_FAILED'));
                try { resolve(JSON.parse(stdout)); }
                catch (parseError) { reject(parseError); }
            });
        });
    }
    const connect = async request => {
        if (pendingHandoff || !await backend.canStartDirect() || !request.allowed()) return;
        const selection = ['--select'];
        if (config.phone) selection.push(config.phone);
        if (wakeAdapterOnFirstAttempt) {
            wakeAdapterOnFirstAttempt = false;
            selection.push('--wake-adapter');
        }
        const {phone, adapterWoke} = await runHelper('p18_bluetooth.py', selection, 15000);
        if (adapterWoke) log('Wireless CarLife woke the factory Bluetooth adapter');
        if (phone === null) {
            if (!waitingForPairing) log('Wireless CarLife waiting for an eligible BMW Bluetooth pairing');
            waitingForPairing = true;
            // PR #3 (KayipCheung): some phones omit SPP in the background.
            // A missing Bluetooth result is never permission to pick an arbitrary LAN phone.
            if (!connect.pinned && request.allowed() && request.tryRemembered)
                await request.tryRemembered();
            return {waitingForPairing: true};
        }
        waitingForPairing = false;
        if (!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(phone) ||
            !await backend.canStartDirect() || !request.allowed()) return;
        const args = [phone, config.control, config.group || '', config.name || '', String(config.frequency)];
        if (config.p2pPeer) args.push('--peer', config.p2pPeer);
        if (config.requireFactoryBridge) args.push('--require-factory-bridge');
        args.push('--hold-for-session');
        const handoff = startDirectHandoff('/var/opt/mgu-python/current/bin/python3',
            [path.join(packageFiles, 'carlife-p2p.py'), ...args], log);
        pendingHandoff = handoff;
        handoff.closed.then(() => {
            if (pendingHandoff === handoff) pendingHandoff = undefined;
        });
        let started = false;
        let firstFrameTimer;
        function endHandoff() {
            clearTimeout(firstFrameTimer);
            handoff.release();
        }
        try {
            const directPeer = await handoff.peer;
            if (!request.allowed() || !isDirectInterface(directPeer) ||
                (config.group && directPeer.interface !== config.group) ||
                (config.requireFactoryBridge && directPeer.transport !== 'factory-p2p-bridge') ||
                (config.p2pPeer && directPeer.transport === 'factory-p2p-bridge')) return;
            log('Wireless CarLife Wi-Fi Direct peer ready');
            const firstFrameTimeout = directPeer.transport === 'factory-p2p-bridge' ? 42000 : 20000;
            firstFrameTimer = setTimeout(endHandoff, firstFrameTimeout);
            started = await backend.connect('wireless', undefined, Object.assign({}, request, {
                directPeer: Object.assign({}, directPeer, {pairedBluetoothAddress: phone}),
                onFirstFrame(current) {
                    clearTimeout(firstFrameTimer);
                    return request.onFirstFrame(current);
                },
                onEnd: endHandoff
            }));
        } finally {
            if (!started) endHandoff();
        }
    };
    connect.pinned = !!(config.phone || config.p2pPeer);
    connect.cancel = () => {
        if (child) child.kill('SIGTERM');
        if (pendingHandoff) pendingHandoff.release();
    };
    return connect;
}

async function run() {
    const {configs} = require('./native-menu-config.json');
    const someip = require('/usr/lib/someip.node');
    const cleanup = [];
    const proxies = new Map();
    let stopping = false;
    let drain;

    function proxy(key, instance) {
        const name = key + '/' + instance;
        if (!proxies.has(name)) {
            const pending = (async () => {
                if (!configs[key] || !/^[-a-zA-Z0-9_]+$/.test(instance)) throw Error('Invalid SOME/IP interface');
                const client = await someip.buildProxy(configs[key], instance);
                await client.init();
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(Error(instance + ' unavailable')), 45000);
                    client.subscribeToAvailability(flag => {
                        if (flag) { clearTimeout(timeout); resolve(); }
                    });
                });
                return client;
            })();
            proxies.set(name, pending);
            pending.catch(() => { if (proxies.get(name) === pending) proxies.delete(name); });
        }
        return proxies.get(name);
    }

    async function cleanupFromExit() {
        stopping = true;
        if (!drain) drain = (async () => {
            while (cleanup.length) {
                try { await cleanup.pop()(); } catch (error) { log(error); }
            }
        })();
        await drain;
    }

    function stop() {
        if (stopping) return;
        cleanupFromExit().then(() => process.exit(0));
    }
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);

    try {
        let ready = false;
        for (let attempt = 0; attempt < 30 && !stopping; ++attempt) {
            if (await statusProbe()) { ready = true; break; }
            await wait(1500);
        }
        if (!ready) throw Error('The native CarLife bridge did not become ready');
        for (const name of interfaces) cleanup.push(startDiscovery(name));
        // Allow the factory HMI to settle after a cold boot.
        await wait(12000);
        let automatic;
        const media = require('./carlife-media-source').create({
            proxy, log, current: () => wireless.mediaSession(),
            peer: address => new Promise(resolve => {
                execFile('/var/opt/mgu-python/current/bin/python3',
                    [path.join(packageFiles, 'p18_bluetooth.py'), '--media-peer', address],
                    {timeout: 4000, maxBuffer: 2048}, (error, stdout) => {
                        try { resolve(error ? null : JSON.parse(stdout)); }
                        catch (_) { resolve(null); }
                    });
            }),
            devices: async () => (await proxy('de.bmw.infotainment.devicemanager.devicepresentation.DevicePresentation', '1'))
                .getValue('deviceList', 1400)
        });
        const wireless = makeWireless({
            onMediaState: media.observe,
            startTransport: (peer, hooks) => startTransport(peer, hooks, log),
            onError: log,
            onDesktop: async () => {
                if (automatic) automatic.pause();
                try {
                    log('Phone requested return to installed apps');
                    const manager = await proxy(
                        'de.bmw.infotainment.a4a.baiducarlife.carlifehmi.BaiduCarLifeManager',
                        'CarLifeManagerInst1'
                    );
                    await manager.callMethod('hideProjectedUi', {}, 2500);
                    const control = await proxy('HMIControl', 'HMI_CID');
                    const result = await control.callMethod('requestGraphicalContext', {
                        initiator: 2,
                        context: {visibleContext: 20974, focusIndex: 0, listIndex: -1}
                    }, 2500);
                    if (result.errorCode !== 0) throw Error('Installed apps navigation failed');
                } catch (error) { log(error); }
            }
        });
        const backend = makeBackend({proxy, bridgeStatus}, wireless);
        cleanup.push(() => backend.close());
        const connectDirect = prepareDirectConnection(backend, cleanup);
        automatic = makeAutomatic({
            file: path.join(packageFiles, 'auto-connect.json'),
            wireless,
            connect: (id, request) => backend.connect('wireless', id, request),
            connectDirect, usbState: backend.usbState,
            async pairBMW(address, isCurrent) {
                if (address) {
                    const paired = await new Promise((resolve, reject) => {
                        execFile('/var/opt/mgu-python/current/bin/python3',
                            [path.join(packageFiles, 'p18_bluetooth.py'), '--is-paired', address],
                            {timeout: 6000, maxBuffer: 1024}, (error, stdout) => {
                                if (error) return reject(error);
                                try { resolve(JSON.parse(stdout).paired === true); }
                                catch (parseError) { reject(parseError); }
                            });
                    });
                    if (paired) return;
                }
                return backend.pairBMW(isCurrent);
            },
            show: (isCurrent, direct) => backend.showAutomatically(isCurrent, direct),
            isWifiReady: name => !!wifiNetwork(name),
            wakeWifi: wakeWirelessWifi,
            log
        });
        cleanup.push(() => automatic.close());
        const panelBackend = Object.assign({}, backend, {
            bluetoothAudio: media.manual,
            automatic,
            connect: (mode, id) => mode === 'wireless' ? automatic.connectManually(id) : backend.connect(mode, id),
            disconnect(mode) {
                if (mode === 'wireless') {
                    automatic.pause();
                    if (connectDirect) connectDirect.cancel();
                }
                return backend.disconnect(mode);
            }
        });

        // The receiver is installed before its app dependency is registered.
        while (!stopping) {
            try {
                cleanup.push(await startAppSocket(panelBackend, wakeWirelessWifi, log));
                break;
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
                await wait(2000);
            }
        }
        if (stopping) return;
        log('Installed CarLife application service ready');
        const timer = setInterval(() => automatic.tick().catch(log), 2000);
        cleanup.push(() => clearInterval(timer));
        log(automatic.status().enabled ? 'Wireless CarLife automatic connection enabled' :
            'Wireless CarLife automatic connection ready for enrollment');
    } catch (error) {
        await cleanupFromExit();
        throw error;
    }
}

if (process.getuid() !== 0) throw Error('CarLife menu runner expects the factory unit bootstrap user');
if (process.argv[2] === '--verify') {
    (async () => {
        const deadline = Date.now() + 9000;
        do {
            if (await statusProbe(true)) return;
            await wait(250);
        } while (Date.now() < deadline);
        process.exitCode = 1;
    })().catch(error => { log(error); process.exitCode = 1; });
} else if (process.argv[2] === '--prepare') {
    prepareRuntime();
} else if (process.argv[2] === '--background') {
    const output = fs.openSync(path.join(runtime, 'menu.log'),
        fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
    const env = Object.assign({}, process.env);
    delete env.LD_PRELOAD;
    const child = spawn(process.execPath, [__filename, '--run'], {env, stdio: ['ignore', output, output]});
    fs.closeSync(output);
    child.unref();
} else if (process.argv[2] === '--run') {
    run().catch(error => { log(error); process.exit(1); });
} else {
    throw Error('Specify --prepare, --background, or --run');
}
