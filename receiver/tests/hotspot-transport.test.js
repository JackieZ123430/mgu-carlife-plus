'use strict';
const assert = require('assert'), fs = require('fs'), vm = require('vm');
const EventEmitter = require('events');
function setup() {
    let helper, worker, sample, args, forks = 0, spawns = 0;
    const errors = [], done = [], log = [];
    function child() {
        const value = new EventEmitter();
        value.connected = true;
        value.stdin = new EventEmitter(); value.stdin.end = () => {value.released = true;};
        value.stdout = new EventEmitter(); value.stderr = new EventEmitter();
        value.kill = () => {value.killed = true;}; value.send = (message, callback) => { value.sent = message.kind; callback(); };
        return value;
    }
    const module = {exports: {}};
    vm.runInNewContext(fs.readFileSync(require('path').join(__dirname, '../src/wireless-worker.js'), 'utf8'), {
        module, __filename: '/runtime/wireless-worker.js', __dirname: '/runtime',
        setTimeout: () => 1, clearTimeout() {},
        require(name) {
            if (name === 'child_process') return {
                fork() {forks++; return worker = child();},
                spawn(_cmd,params) {args=params;spawns++; return helper = child();}
            };
            if (name === './carlife-wireless') return {create() {}};
            if (name === './carlife-mute-monitor') return {monitor(_change,_log,onSample) {sample=onSample;}};
            throw Error(name);
        }
    });
    const hooks = {video() {}, done: value => done.push(value), error: value => errors.push(value)};
    return {sample:value=>sample(value),start: peer => module.exports.startTransport(peer, hooks, line => log.push(line)),
        get args() {return args;}, log,
        get helper() {return helper;}, get worker() {return worker;},
        get forks() {return forks;}, get spawns() {return spawns;}, errors, done};
}
const peer = {interface: 'wlan_bridge', local: '172.16.222.97', address: '172.16.222.100'};
const stale = setup(), mac = '02:00:01:02:03:04';
stale.start({...peer,discoveryMac:mac});
assert.deepEqual(stale.args.slice(1),[peer.local,peer.address,mac]);
stale.helper.stderr.emit('data',Buffer.from('HOTSPOT_ARP_CON'));
stale.helper.stderr.emit('data',Buffer.from('FLICT\nsome error '+mac+'\n'));
stale.helper.emit('close',1);
assert(!stale.forks && stale.log[0].includes('HOTSPOT_ARP_CONFLICT'));
assert(!stale.log.join(' ').includes(mac));
assert.deepEqual(stale.errors,['HOTSPOT_ARP_CONFLICT']);
for(const route of [peer, {...peer,interface:'wlan0'}, {...peer,transport:'factory-p2p-bridge'}]) {
    const x=setup(), transport=x.start(route);
    if(x.helper) x.helper.stdout.emit('data',Buffer.from('{"ready":true}\n'));
    assert(transport.confirmMusicSource());
    assert.strictEqual(x.worker.sent,'confirmMusicSource');
    x.worker.emit('message',{kind:'video'});
    assert(!transport.playbackGuard());
    x.sample(false);
    const token=transport.playbackGuard();
    assert(token);
    x.worker.emit('message',{kind:'input'});
    assert(!transport.resumeAfterSwitch(token));
    const beforeMute=transport.playbackGuard();
    x.sample(true); x.sample(false);
    assert(!transport.resumeAfterSwitch(beforeMute));
    const fresh=transport.playbackGuard();
    assert(transport.resumeAfterSwitch(fresh));
    assert.equal(x.worker.sent,'resumeAfterSwitch');
    assert(!transport.resumeAfterSwitch(fresh));
    x.worker.emit('exit',0,null);
}
const active = setup(); active.start(peer); assert.equal(active.forks, 0);
active.helper.stdout.emit('data', Buffer.from('{"ready":true}\n'));
assert.equal(active.forks, 1);
active.worker.emit('exit', 0, null);
assert(active.helper.released); assert.deepEqual(active.done, [false]);
const cancelled = setup(); const pending = cancelled.start(peer); pending.cancel();
cancelled.helper.stdout.emit('data', Buffer.from('{"ready":true}\n'));
assert.equal(cancelled.forks, 0); assert(cancelled.helper.killed);
assert.deepEqual(cancelled.done, [false]);
const failed = setup(); failed.start(peer); failed.helper.emit('error', Error('missing'));
assert.equal(failed.forks, 0); assert.deepEqual(failed.errors, ['HOTSPOT_ROUTE_UNAVAILABLE']);
assert.deepEqual(failed.done, [true]);
for (const value of [{...peer, interface: 'wlan0'}, {...peer, transport: 'factory-p2p-bridge'}]) {
    const original = setup(); original.start(value);
    assert.equal(original.spawns, 0); assert.equal(original.forks, 1);
    original.worker.emit('exit', 0, null);
}
console.log('PASS: hotspot lease before TCP, cancel before readiness, failure closure and unchanged LAN/P2P paths');
