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
    const arp = new Map(), sessions = [], errors = [], shown = [], attempts = [];
    const mod = {exports: {}};
    const clock = {ms: 100000};
    const mockFs = {
        constants: fs.constants, lstatSync: () => ({isSocket: () => true}),
        openSync() { throw Error('No raw capture snapshot'); },
        readFileSync(name) {
            assert.strictEqual(name, '/proc/net/arp');
            return Array.from(arp, ([ip, mac]) => ip + ' 0x1 0x2 ' + mac + ' * wlan_bridge').join('\n');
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
    return {auto, wireless, sessions, arp, errors, shown, attempts, announce, direct, clock,
        close() { auto.close(); wireless.close(); }};
}

(async () => {
    let t = await fixture(true,{usbPending:async()=>true});
    t.direct.wait = new Promise(resolve => {t.direct.release=resolve;});
    const usbNegotiation = t.auto.tick();
    await flush();
    assert.strictEqual(t.attempts.length,1);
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
    assert.strictEqual((await t.wireless.status()).state,'connected');
    t.close();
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
    console.log('PASS: manual enrollment, restart, changed IP, wrong/ambiguous MAC, first frame, pause, disable, Direct handoff, pinned phone, Wi-Fi wake, hotspot-only opt-in, delayed HMI and other projections');
})().catch(error => { console.error(error); process.exitCode = 1; })
    .then(() => {
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
        fs.rmdirSync(dir);
    });
