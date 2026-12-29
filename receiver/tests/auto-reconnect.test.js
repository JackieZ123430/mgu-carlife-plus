'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');
const automatic = require('../src/carlife-auto-reconnect');
const backend = require('../src/carlife-backend');
const source = fs.readFileSync(path.join(__dirname, '../src/carlife-wireless.js'), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carlife-reconnect-'));
const file = path.join(dir, 'auto-connect.json');
const original = '02:01:02:03:04:05';
const other = '02:10:20:30:40:50';
const flush = () => new Promise(resolve => setImmediate(resolve));

async function fixture(useDirect = true, options = {}) {
    const udp = new EventEmitter();
    udp.bind = udp.close = () => {};
    const arp = new Map(), snapshot = [], sessions = [], errors = [], shown = [], attempts = [];
    const mod = {exports: {}};
    const clock = {ms: 100000};
    const mockFs = {
        constants: fs.constants, lstatSync: () => ({isSocket: () => true}),
        openSync(name) {
            if (name.endsWith('/phones-wlan_bridge.json') && snapshot.length) return 8;
            throw Error('No raw capture snapshot');
        },
        fstatSync() {return {isFile:()=>true,uid:13005,mode:0o644,size:220};},
        closeSync() {},
        readFileSync(name) {
            if (name===8) return JSON.stringify({version:2,interface:'wlan_bridge',devices:snapshot});
            assert.strictEqual(name, '/proc/net/arp');
            return Array.from(arp, ([ip, mac]) => ip + ' 0x1 ' +
                (mac ? '0x2 ' + mac : '0x0 00:00:00:00:00:00') + ' * wlan_bridge').join('\n');
        }
    };
    vm.runInNewContext(source, {
        module: mod, Buffer, Date: {now: () => clock.ms}, setTimeout, clearTimeout, clearInterval,
        require(name) {
            if (name === 'fs') return mockFs;
            if (name === 'dgram') return {createSocket: () => udp};
            if (name === 'os') return {networkInterfaces: () => ({
                wlan_bridge: [{family:'IPv4', address:'192.0.2.1', netmask:'255.255.255.0'}]
            })};
            if (name === './carlife-auto-reconnect') return automatic;
            if (name === './carlife-wireless-session') return {};
            return require(name);
        }
    });
    const wireless = mod.exports.create({
        onError: error => errors.push(error.message),
        startTransport(peer, hooks) { sessions.push({peer, hooks}); return {cancel() {}}; }
    });
    await wireless.status();
    function announce(address, mac) {
        if (mac) arp.set(address, mac);
        udp.emit('message', Buffer.from('CarlifeHost'), {address});
    }
    const direct = async request => { attempts.push(request); if (direct.wait) await direct.wait; };
    direct.cancel = () => { if (direct.release) direct.release(); };
    const auto = automatic.create(Object.assign({file, wireless, connect: wireless.connect,
        connectDirect: useDirect ? direct : undefined, show: current => shown.push(current()),
        now: () => clock.ms, wallNow: () => clock.ms, log: value => {
            if (value instanceof Error) errors.push(value.message);
        }}, options));
    return {auto, wireless, sessions, arp, snapshot, errors, shown, attempts, announce, direct, clock,
        close() { auto.close(); wireless.close(); }};
}

// Use the real Bluetooth -> LAN fallback with a controlled factory pairing probe.
// No OEM node modules, network, Bluetooth adapter or real preference file needed.
async function testDiscoveryFallback() {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/native-menu-runtime.js'), 'utf8');
    const prepare = runtime.slice(runtime.indexOf('function prepareDirectConnection('),
        runtime.indexOf('async function run()'));
    for (const mode of ['new','mismatch','pinned','ambiguous','saved','disabled','usb','paused']) {
        const t = await fixture();
        const phones = [];
        const api = backend.create({proxy:async()=>({getValue:async key =>
            key === 'sessionActive' ? false : key === 'deviceList' ? phones : ['CARLIFE']})}, t.wireless);
        let probes=0;
        const config = {enabled:true, control:'wlan0', frequency:0};
        if (mode === 'pinned') config.phone = other;
        const makeDirect = vm.runInNewContext(prepare + ';prepareDirectConnection', {
            path, packageFiles:dir, log:()=>{}, fs:{
                lstatSync:()=>({isFile:()=>true,uid:0,mode:0o600,size:100}),
                readFileSync:()=>JSON.stringify(config)
            },
            execFile(_path, args, options, reply) {
                ++probes;
                setImmediate(()=>{
                    // Discovery completes while the Bluetooth query is outstanding.
                    t.announce('192.0.2.2',mode === 'mismatch' ? other : original);
                    if (mode === 'ambiguous') t.announce('192.0.2.3',original);
                    if (mode === 'paused') auto.pause();
                    if (mode === 'usb') phones.push({present:true,connectedTechnologies:['USB'],capabilities:['CARLIFE']});
                    reply(null,'{"phone":null}','');
                });
                return {kill(){}};
            }
        });
        const errors=[];
        const auto = automatic.create({file:mode==='new'?file+'.new':file,wireless:t.wireless,
            connect:(id,request)=>api.connect('wireless',id,request),
            connectDirect:makeDirect(api,[]),now:()=>t.clock.ms,wallNow:()=>t.clock.ms,
            show:()=>{},log:x=>{if (x instanceof Error) errors.push(x.message);}});
        if (mode==='disabled') auto.toggle();
        await auto.tick();
        assert.strictEqual(t.sessions.length, mode==='saved'?1:0, mode);
        assert.strictEqual(probes,mode==='disabled'?0:1,mode);
        if (mode==='disabled') auto.toggle();
        if (mode==='new') {
            for (const delay of [3999,1,4000,4000,4000]) {
                t.clock.ms+=delay;
                await auto.tick();
            }
            assert.strictEqual(probes,4,'slow down after three quick pairing retries');
            assert.strictEqual(t.sessions.length,0,'unregistered LAN phone');
        }
        if (mode==='saved') {
            t.arp.set('192.0.2.2',other);
            t.sessions[0].hooks.video();
            assert.deepStrictEqual(t.errors,['PHONE_WIFI_IDENTITY_CHANGED']);
        }
        assert.deepStrictEqual(errors,[],mode);
        auto.close(); api.close(); t.close();
    }
    console.log('PASS: SPP missing, saved LAN fallback, unknown/pinned/ambiguous phones, USB, cancel, disable, backoff');
}

(async () => {
    let wired = 'none';
    let t = await fixture(true,{usbState:async()=>wired});
    t.direct.wait = new Promise(resolve => {t.direct.release=resolve;});
    const usbNegotiation = t.auto.tick();
    await flush();
    assert.strictEqual(t.attempts.length,1);
    wired = 'pending';
    await t.auto.tick();
    assert(!t.attempts[0].allowed());
    await usbNegotiation;
    t.announce('192.0.2.2');
    t.wireless.connect('1',{automatic:true});
    await t.auto.tick();
    assert.strictEqual((await t.wireless.status()).state,'available');
    t.wireless.connect('1',{automatic:true});
    t.sessions[1].hooks.video();
    await t.auto.tick();
    assert.strictEqual((await t.wireless.status()).state,'connected','a charge cable must not end a live projection');
    wired = 'active';
    await t.auto.tick();
    assert.strictEqual((await t.wireless.status()).state,'available','active USB takes over even after first frame');
    t.clock.ms+=40000;
    await t.auto.tick();
    assert.strictEqual(t.attempts.length,1,'wired CarLife must suppress background negotiation');
    wired='none';
    t.clock.ms+=2000;
    await t.auto.tick();
    assert.strictEqual(t.attempts.length,1,'do not negotiate during USB accessory re-enumeration');
    t.clock.ms+=6000;
    await t.auto.tick();
    assert.strictEqual(t.attempts.length,2,'wireless discovery returns after unplugging');
    t.close();
    let resolveUsb;
    t = await fixture(true,{usbState:()=>new Promise(resolve=>{resolveUsb=resolve;})});
    t.announce('192.0.2.2');
    t.wireless.connect('1',{automatic:true});
    const pendingRead = t.auto.tick();
    t.sessions[0].hooks.video();
    resolveUsb('active');
    await pendingRead;
    assert.strictEqual((await t.wireless.status()).state,'available','first frame raced with active USB');
    t.wireless.connect('1',{automatic:true});
    t.sessions[1].hooks.video();
    const staleRead = t.auto.tick();
    t.wireless.disconnect();
    t.wireless.connect('1',{});
    t.sessions[2].hooks.video();
    resolveUsb('active');
    await staleRead;
    assert.strictEqual((await t.wireless.status()).state,'connected','stale USB read must not close a replacement session');
    t.close();
    console.log('PASS: USB precedence, charging, accessory re-enumeration, unplug, first-frame race and stale replies');
    // With automatic connection switched off, a manual worker still holds the
    // bridge between selecting a phone and the first frame.
    for (const firstFrame of [false,true]) {
        let usbState='pending';
        let resolveActive;
        const manual = await fixture(false, {usbState:() => usbState==='active' ?
            new Promise(resolve=>{resolveActive=resolve;}) : Promise.resolve(usbState)});
        try {
            manual.announce('192.0.2.2');
            await manual.auto.connectManually('1');
            await manual.auto.tick();
            assert.strictEqual((await manual.wireless.status()).state,'connecting','charging must not cancel manual start');
            usbState='active';
            const tick=manual.auto.tick();
            if (firstFrame) manual.sessions[0].hooks.video();
            if (resolveActive) resolveActive('active');
            await tick;
            assert.strictEqual((await manual.wireless.status()).state,'available',
                'active USB must cancel a manual start, even when auto-connect is off');
            manual.sessions[0].hooks.video();
            assert(!manual.wireless.mediaSession(),'late manual video must not reclaim USB');
        } finally { manual.close(); }
    }
    console.log('PASS: manual startup yields to active USB before or during first frame, charging is harmless');
    t = await fixture();
    t.announce('192.0.2.2');
    await t.auto.connectManually('1');
    assert(!fs.existsSync(file));
    t.arp.set('192.0.2.2', original); // ARP may resolve only once TCP starts.
    t.sessions[0].hooks.video(); await flush();
    assert(fs.existsSync(file), 'manual first frame must remember a verified hotspot phone in Direct mode');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file)), {version:1, interface:'wlan_bridge', mac:original});
    assert.deepStrictEqual(t.errors, []);
    t.close();
    await testDiscoveryFallback();

    t = await fixture();
    t.announce('192.0.2.2', other);
    await t.auto.tick();
    assert.strictEqual(t.sessions.length, 0);
    assert.strictEqual(t.attempts.length, 1);
    t.announce('192.0.2.9', original);
    await t.auto.tick();
    assert.strictEqual(t.sessions[0].peer.address, '192.0.2.9');
    assert.strictEqual(t.shown.length, 0);
    t.sessions[0].hooks.video(); await flush();
    assert.deepStrictEqual(t.shown, [true]);
    t.auto.pause(); t.wireless.disconnect();
    t.clock.ms += 16000; await t.auto.tick();
    t.announce('192.0.2.9', original); await t.auto.tick();
    assert.strictEqual(t.sessions.length, 1);
    t.clock.ms += 32000; t.announce('192.0.2.9', original); await t.auto.tick();
    assert.strictEqual(t.sessions.length, 2);
    t.arp.set('192.0.2.9', other);
    t.sessions[1].hooks.video(); await flush();
    assert.deepStrictEqual(t.errors, ['PHONE_WIFI_IDENTITY_CHANGED']);
    assert.strictEqual(t.shown.length, 1);
    t.auto.toggle(); t.close();

    t = await fixture();
    assert(!t.auto.status().enabled);
    t.announce('192.0.2.9', original); await t.auto.tick();
    assert.strictEqual(t.sessions.length + t.attempts.length, 0);
    t.auto.toggle();
    t.announce('192.0.2.10', original); await t.auto.tick();
    assert.strictEqual(t.sessions.length, 0, 'ambiguous identity');
    t.close();

    t = await fixture();
    t.auto.pause();
    for (let i = 0; i < 18; i++) {
        t.clock.ms += 2000;
        await t.auto.tick();
    }
    assert.strictEqual(t.attempts.length, 0, 'manual stop must suppress Direct fallback');
    t.announce('192.0.2.10', original);
    await t.auto.tick();
    assert.strictEqual(t.sessions.length, 1, 'phone returned while the receiver kept polling');
    t.close();

    t = await fixture();
    t.direct.wait = new Promise(resolve => { t.direct.release = resolve; });
    const pending = t.auto.tick(); await flush();
    t.announce('192.0.2.11', original);
    await t.auto.tick();
    assert(!t.attempts[0].allowed(), 'late discovery must supersede a pending Direct negotiation');
    await pending; await t.auto.tick();
    assert.strictEqual(t.sessions.length, 1);
    t.close();

    t = await fixture();
    t.direct.pinned = true;
    t.announce('192.0.2.9', original); await t.auto.tick();
    assert.strictEqual(t.sessions.length, 0);
    assert.strictEqual(t.attempts.length, 1);
    t.close();

    let wakes = 0;
    t = await fixture(true, {isWifiReady: () => false, wakeWifi: async () => { ++wakes; }});
    await t.auto.tick();
    assert.strictEqual(wakes, 1);
    t.announce('192.0.2.9', original);
    await t.auto.tick();
    assert.strictEqual(t.sessions.length, 1);
    t.close();

    fs.unlinkSync(file);
    t = await fixture();
    t.announce('192.0.2.2', original);
    await t.auto.connectManually('1');
    t.arp.set('192.0.2.2', other);
    t.sessions[0].hooks.video(); await flush();
    assert(!fs.existsSync(file), 'identity changed before video');
    t.wireless.disconnect();
    await t.auto.connectManually('1');
    t.sessions[1].hooks.video(); t.auto.pause(); await flush();
    assert(!fs.existsSync(file), 'cancelled first frame');
    t.close();

    t = await fixture(false);
    t.announce('192.0.2.2', original);
    await t.auto.connectManually('1'); t.sessions[0].hooks.video(); await flush();
    assert(!fs.existsSync(file), 'hotspot-only enrollment remains opt-in');
    t.wireless.disconnect(); t.auto.toggle();
    await t.auto.connectManually('1'); t.sessions[1].hooks.video(); await flush();
    assert(t.auto.status().enabled);
    t.wireless.disconnect(); t.close();

    // A changed MAC never grants automatic access. Re-select the phone and
    // require a verified first frame before replacing an existing preference.
    t=await fixture(false);
    t.announce('192.0.2.2', other);
    await t.auto.tick(); assert.strictEqual(t.sessions.length,0);
    await t.auto.connectManually('1');
    assert.strictEqual(JSON.parse(fs.readFileSync(file)).mac,original);
    t.sessions[0].hooks.done(true);
    assert.strictEqual(JSON.parse(fs.readFileSync(file)).mac,original);
    await t.auto.connectManually('1');
    t.sessions[1].hooks.video(); await flush();
    assert.strictEqual(JSON.parse(fs.readFileSync(file)).mac,other,'manual hotspot reconnect must renew the saved identity');
    t.wireless.disconnect();t.close();
    t=await fixture(false);
    t.announce('192.0.2.7',other);
    await t.auto.tick();
    assert.strictEqual(t.sessions.length,1);
    assert.strictEqual(t.sessions[0].peer.address,'192.0.2.7');
    t.sessions[0].hooks.video();await flush();
    assert.deepStrictEqual(t.shown,[true]);
    console.log('PASS: renewed hotspot identity only after selection and verified video, restart and DHCP change');
    t.wireless.disconnect(); t.close();
    for (const mode of ['timeout','cancel','wrong','expired','conflict','renew']) {
        t=await fixture(false);
        const address='192.0.2.9';
        t.snapshot.push({address,mac:original,seenAt:t.clock.ms});
        t.arp.set(address, mode==='conflict' ? other : null);
        if (mode==='expired') t.clock.ms += 9000;
        try {
            await t.auto.tick();
            assert.strictEqual(t.sessions.length,0,'no guessed identity '+mode);
            if (mode==='expired') {
                assert.strictEqual((await t.wireless.status()).phones.length,0);
            } else if(mode==='conflict') {
                assert.throws(()=>t.auto.connectManually('1'),/PHONE_WIFI_IDENTITY_CHANGED/);
            } else {
                await t.auto.connectManually('1');
                const call=t.sessions[0];
                assert.strictEqual(call.peer.discoveryMac,original);
                if (mode==='timeout') {
                    call.hooks.error('EHOSTUNREACH');
                    call.hooks.done(true);
                    assert(t.errors.includes('Hotspot TCP EHOSTUNREACH, ARP incomplete'));
                    assert((await t.wireless.status()).message.includes('车机热点'));
                } else {
                    if (mode==='cancel') t.auto.pause();
                    t.arp.set(address,mode==='wrong'?other:original);
                    call.hooks.video();await flush();
                }
            }
            assert.strictEqual(JSON.parse(fs.readFileSync(file)).mac,mode==='renew'?original:other,mode);
        } finally { t.close(); }
    }
    console.log('PASS: hotspot discovery binding, incomplete ARP diagnostics, cancellation, conflict and fresh first frame');
    t=await fixture(false);
    t.auto.toggle(); assert(!fs.existsSync(file)); t.close();
    let active = false, visible = 0, connects = 0;
    const records = [];
    const api = backend.create({proxy: async name => name.includes('DevicePresentation') ? {
        getValue: async key => key === 'deviceList' ? records : ['CARLIFE']
    } : {
        getValue: async key => key === 'sessionActive' && active,
        callMethod: async key => { assert.strictEqual(key, 'requestProjectedUi'); ++visible; }
    }}, {status: async () => ({state:'available'}), connect: () => { ++connects; }});
    const request = {automatic:true, allowed:() => true};
    const usb = {present:true,connectedTechnologies:['USB'],capabilities:['CARLIFE'],active:[]};
    records.push({present:true,connectedTechnologies:[4],configured:[50]});
    assert.strictEqual(await api.canStartDirect(),false,'USB and CarLife numeric enums');
    assert.strictEqual(await api.usbState(),'pending');
    records[0].active=['CARLIFE'];
    assert.strictEqual(await api.usbState(),'active');
    records[0]={present:true,visibleTechnologies:['USB'],capabilities:['CARLIFE']};
    assert.strictEqual(await api.usbState(),'pending','USB detected before connectedTechnologies');
    records[0]={present:true,connectedTechnologies:['USB'],active:[50]};
    assert.strictEqual((await api.status()).wired.state,'connected','active role may precede capabilities');
    records[0]={present:true,connectedTechnologies:['USB'],capabilities:['USB_STORAGE']};
    assert.strictEqual(await api.usbState(),'none','plain USB storage must not block Wi-Fi');
    records.pop();
    records.push(usb);
    assert.strictEqual(await api.canStartDirect(), false, 'USB CarLife must win before its session starts');
    await api.connect('wireless','1',request);
    assert.strictEqual(connects,0);
    usb.present = false;
    assert.strictEqual(await api.canStartDirect(),true);
    records.pop();
    assert.strictEqual(await api.canStartDirect(),true);
    records.push({active:['CARPLAY']});
    await api.connect('wireless', '1', request);
    assert.strictEqual(connects, 0);
    records.pop();
    await api.connect('wireless', '1', request);
    assert.strictEqual(connects, 1);
    setImmediate(() => { active = true; });
    await api.showAutomatically(() => true, false);
    assert.strictEqual(visible, 1, 'HMI may signal sessionActive after the first Wi-Fi frame');
    records.push({active:['ANDROID_AUTO']});
    await api.showAutomatically(() => true, false);
    assert.strictEqual(visible, 1);
    api.close();
    // The phone was unplugged without the OEM stop callback. Only release
    // the previously observed generation after a continuous idle window.
    let ms = 0, currentList = [{present:true,connectedTechnologies:[4],active:[50]}];
    const calls = [];
    const unplug = backend.create({
        proxy: async name => name.includes('DevicePresentation') ?
            {getValue:async()=>currentList} : {getValue:async()=>active},
        now:()=>ms,
        bridgeStatus:async generation => {
            calls.push(generation);
            return {factoryActive:!generation,factoryGeneration:37};
        }
    });
    assert.strictEqual(await unplug.usbState(),'active');
    currentList=[];
    await unplug.usbState();
    assert.deepStrictEqual(calls,[],'active OEM session holds the player');
    active=false;
    assert.strictEqual(await unplug.usbState(),'unknown','hold auto-connect while stale ownership is checked');
    ms=5999;
    assert.strictEqual(await unplug.usbState(),'unknown');
    assert.deepStrictEqual(calls,[0],'brief USB disappearance must not clear ownership');
    currentList=[{present:true,visibleTechnologies:['USB'],configured:['CARLIFE']}];
    await unplug.usbState();
    ms=6200;
    currentList=[];
    await unplug.usbState();
    ms=13000;
    active=undefined;
    await unplug.usbState();
    active=false;
    await unplug.usbState();
    assert.deepStrictEqual(calls,[0,0,0],'replug and unknown session status restart the idle check');
    ms+=6000;
    assert.strictEqual(await unplug.usbState(),'none','release before starting the next wireless attempt');
    await unplug.usbState();
    assert.deepStrictEqual(calls,[0,0,0,37],'release only once for the matching session');
    unplug.close();
    console.log('PASS: cable pull with missing stop, replug, idle confirmation and single release');
    // With automatic connection disabled the app can miss both insert and
    // unplug. Opening it again should recover without a second cable cycle.
    let owned = false, attempts = 0;
    const probes = [];
    const reopened = backend.create({
        proxy:async name => name.includes('DevicePresentation') ?
            {getValue:async key=>key === 'deviceList' ? [] : ['CARLIFE']} : {getValue:async()=>false},
        now:()=>ms,
        bridgeStatus:async generation => {
            probes.push(generation);
            if (generation === 52) owned = false;
            return {factoryActive:owned, factoryGeneration:52};
        }
    }, {
        status:async()=>({state:'available',canConnect:true,phones:[{id:'a'}]}),
        connect:async()=>{ ++attempts; }
    });
    assert.strictEqual((await reopened.status()).wireless.canConnect,true);
    ms+=1500;
    await reopened.status();
    assert.deepStrictEqual(probes,[0],'no extra bridge requests on ordinary UI refreshes');
    owned=true;
    ms+=30000;
    const held=(await reopened.status()).wireless;
    assert.strictEqual(held.canConnect,false);
    assert.strictEqual(held.phones.length,0);
    assert(held.message.includes('USB'));
    ms+=5999;
    let blocked;
    try { await reopened.connect('wireless','a'); } catch (error) { blocked=error; }
    assert(blocked && blocked.userMessage === held.message,'a stale button must not start a wireless worker');
    assert.strictEqual(attempts,0);
    ms+=1;
    await reopened.connect('wireless','a');
    assert.deepStrictEqual(probes,[0,0,52]);
    assert.strictEqual(attempts,1);
    reopened.close();
    console.log('PASS: missed USB insert and removal while app closed, stale button and manual reconnection');
    let finishProbe;
    let attemptsWhileChecking=0;
    const racing = backend.create({
        proxy:async name=>name.includes('DevicePresentation') ?
            {getValue:async key=>key==='deviceList' ? currentList : ['CARLIFE']} : {getValue:async()=>false},
        now:()=>ms,
        bridgeStatus:()=>new Promise(resolve=>{finishProbe=resolve;})
    },{
        status:async()=>({state:'available',canConnect:true,phones:[{id:'a'}]}),
        connect:async()=>{++attemptsWhileChecking;}
    });
    currentList=[{present:true,connectedTechnologies:[4],active:[50]}];
    assert.strictEqual(await racing.usbState(),'active');
    currentList=[];
    const inFlight=racing.usbState();
    await flush();
    let staleButton;
    try {await racing.connect('wireless','a');} catch (error) {staleButton=error;}
    finishProbe({factoryActive:false});
    await inFlight;
    assert.strictEqual(attemptsWhileChecking,0,'do not start a worker during a concurrent USB check');
    assert(staleButton && staleButton.userMessage.includes('USB'));
    assert.strictEqual((await racing.status()).wireless.canConnect,true);
    racing.close();
    console.log('PASS: overlapping USB probe and manual request preserve the single-client bridge');
    console.log('PASS: manual enrollment, restart, changed IP, wrong/ambiguous MAC, first frame, pause, disable, Direct handoff, pinned phone, Wi-Fi wake, hotspot-only opt-in, delayed HMI and other projections');
})().catch(error => { console.error(error); process.exitCode = 1; })
    .then(() => {
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
        fs.rmdirSync(dir);
    });
