'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const {EventEmitter} = require('events');

const bridge = new EventEmitter();
const writes = [], keys = [];
bridge.setTimeout = () => {};
bridge.destroy = () => { bridge.destroyed = true; };
bridge.write = data => { writes.push(Buffer.from(data)); return !bridge.writableLength; };
let video, audio, paused = 0, resumed = 0;
const channel = {pause() { paused++; }, resume() { resumed++; }};
const target = {exports:{}};
const timers = new Map();
let seq = 0;
vm.runInNewContext(fs.readFileSync(require.resolve('../src/carlife-wireless'), 'utf8'), {
    module:target, Buffer, process:{hrtime:process.hrtime, stderr:{write(){}}},
    setInterval, clearInterval, clearTimeout(id){timers.delete(id);},
    setTimeout(fn,ms){timers.set(++seq,{fn,ms});return seq;},
    require(name) {
        if (name === 'net') return {isIPv4:require('net').isIPv4, createConnection:()=>bridge};
        if (name === 'os') return {networkInterfaces:()=>({wlan0:[{family:'IPv4',address:'192.0.2.1',netmask:'255.255.255.0'}]})};
        if (name === './carlife-wireless-session') return {start(...args) {
            video = args[2]; audio = args[9]; args[8](code => keys.push(code));
            return {cancel(){}, done:new Promise(()=>{}), audio:{}};
        }};
        if (name === './carlife-auto-reconnect') return require('../src/carlife-auto-reconnect');
        return require(name);
    }
});
const errors = [];
const w = target.exports.create({beforeTransport(){}, onError:error=>errors.push(error.message)});
const reply = obj => bridge.emit('data', Buffer.from(JSON.stringify(obj)+'\n'));
try {
    const peer = {local:'192.0.2.1',address:'192.0.2.2',interface:'wlan0'};
    w.connectKnown(peer);
    reply({listenerCaptured:true,handlerCaptured:true,factoryActive:true});
    assert.deepStrictEqual(errors,['FACTORY_CARLIFE_IN_USE']);
    assert(bridge.destroyed && !video,'no wireless handshake while the OEM session owns the player');
    bridge.removeAllListeners();
    bridge.destroyed=false;
    w.connectKnown(peer);
    reply({listenerCaptured:true,handlerCaptured:true,audioBridge:1});
    reply({audioBridge:1,nativeReady:true,active:true});
    // The local stream can coalesce multiple 100 ms polls while the HMI is
    // busy. Each JSON line fits even when the read exceeds 4 KiB.
    const status = JSON.stringify({audioBridge:1,nativeReady:true,active:true,
        musicLastDrop:'none', trace:'x'.repeat(510)})+'\n';
    const batch = Buffer.from(status.repeat(9));
    assert(batch.length>4096 && status.length<960);
    bridge.emit('data',batch.slice(0,72));
    bridge.emit('data',batch.slice(72));
    assert.strictEqual(bridge.destroyed,false,'valid combined status messages must not close the bridge');
    console.log('PASS: fragmented and combined factory status responses beyond 4 KiB');
    const init = Buffer.from('0000bb800000000200000010','hex');
    const prompt = service => audio(service, service === 0x40001 ? init :
        service === 0x40003 ? Buffer.alloc(3840) : Buffer.alloc(0), 1, service === 0x40003);
    const tags = () => writes.filter((_,i)=>i%2).map(data=>data.readUInt32BE(0));
    prompt(0x40001);
    assert.deepStrictEqual(tags(),[],'TTS Init alone must not take volume focus');
    prompt(0x40003);
    assert.strictEqual(timers.size,1);
    const timeout = Array.from(timers.values())[0];
    assert(timeout.ms>=1500);
    timeout.fn();
    assert.deepStrictEqual(tags(),[0x40001,0x40003,0x40002]);
    prompt(0x40003);
    prompt(0x40002);
    assert.deepStrictEqual(tags().slice(-3),[0x40001,0x40003,0x40002]);
    assert.strictEqual(timers.size,0);
    prompt(0x40001);
    prompt(0x40002);
    assert.strictEqual(timers.size,0);
    console.log('PASS: navigation audio timeout, late PCM and normal End');
    // A voice-assistant session uses a separate channel and may omit its End.
    const voice = service => audio(service, service === 0x50002 ? init :
        service === 0x50003 ? Buffer.alloc(3840) : Buffer.alloc(0), 1, service === 0x50003);
    writes.length = 0;
    voice(0x50002);
    assert.deepStrictEqual(tags(),[],'voice format alone must not claim the volume knob');
    voice(0x50003);
    const speechTimeout = Array.from(timers.values())[0];
    assert(speechTimeout && speechTimeout.ms >= 1800);
    prompt(0x40001);
    prompt(0x40003);
    assert.strictEqual(timers.size,2,'navigation and voice must have independent timers');
    speechTimeout.fn();
    assert.deepStrictEqual(tags(),[0x50002,0x50003,0x40001,0x40003,0x50004]);
    assert.strictEqual(timers.size,1);
    voice(0x50003);
    assert.deepStrictEqual(tags().slice(-2),[0x50002,0x50003],'late voice PCM reopens only voice');
    const beforeStale = writes.length;
    speechTimeout.fn();
    assert.strictEqual(writes.length,beforeStale,'a stale timeout must not end a new prompt');
    voice(0x50006);
    voice(0x50004);
    voice(0x50003);
    assert.deepStrictEqual(tags().slice(-2),[0x50003,0x50006],'interrupt is final even with trailing PCM');
    prompt(0x40002);
    assert.strictEqual(timers.size,0);
    voice(0x50002);
    voice(0x50003);
    voice(0x50004);
    assert.deepStrictEqual(tags().slice(-3),[0x50002,0x50003,0x50004]);
    assert.strictEqual(timers.size,0);
    console.log('PASS: independent voice and navigation, missing voice End, late PCM, interrupt and stale timeout');
    w.resumeAfterSwitch();
    assert.deepStrictEqual(keys,[], 'no playback before first frame');
    bridge.writableLength = 300*1024;
    video(Buffer.alloc(256), 0, channel);
    video(Buffer.alloc(256), 1, channel);
    writes.length = 0;
    w.confirmMusicSource();
    assert.strictEqual(writes[0].readUInt32BE(4),5);
    assert.deepStrictEqual(tags(),[0x3fffd]);
    writes.length = 0;
    const pcm = Buffer.alloc(3840);
    for (let i=0; i<pcm.length; i+=4) {
        pcm.writeInt16LE(i-1920, i);
        pcm.writeInt16LE(1920-i, i+2);
    }
    for (let i=0; i<20; i++) audio(0x30006, pcm, i*20, true);
    assert.strictEqual(writes.length, 40, 'PCM discarded during video backlog');
    for (let i=0; i<20; i++) {
        const h = writes[i*2], body = writes[i*2+1];
        assert.strictEqual(h.readUInt32BE(4),5);
        assert.strictEqual(h.readUInt32BE(8),i*20);
        assert.strictEqual(body.readUInt32BE(0),0x30006);
        assert.deepStrictEqual(body.slice(4),pcm);
    }
    assert.strictEqual(paused,1);
    bridge.emit('drain');
    assert.strictEqual(resumed,1);
    video(Buffer.alloc(256), 2, channel);
    w.resumeAfterSwitch();
    voice(0x50002);
    voice(0x50003);
    assert.strictEqual(timers.size,1);
    w.close();
    const afterStop = writes.length;
    w.confirmMusicSource();
    assert.strictEqual(writes.length,afterStop,'no queued music claim on a closed socket');
    assert.strictEqual(timers.size,0,'no stale prompt cleanup after disconnect');
    w.resumeAfterSwitch();
    assert.deepStrictEqual(keys,[0x1f], 'play only in live session');
    bridge.emit('drain');
    assert.strictEqual(resumed,1);
    console.log('PASS: 20 stereo PCM packets intact under video pressure, drain and cancellation');
    for (const ending of ['', '\n']) {
        bridge.removeAllListeners();
        bridge.destroyed=false;
        const next=target.exports.create({beforeTransport(){},onError:error=>errors.push(error.message)});
        next.connectKnown(peer);
        bridge.emit('data',Buffer.from('x'.repeat(4097)+ending));
        assert.strictEqual(errors[errors.length-1],'BRIDGE_RESPONSE_LIMIT','one oversized line must still fail');
        assert(bridge.destroyed);
        next.close();
    }
} finally { w.close(); }
