'use strict';
const assert=require('assert'),fs=require('fs'),vm=require('vm'),path=require('path');
const EventEmitter=require('events');
const source=fs.readFileSync(path.join(__dirname,'../src/carlife-wireless.js'),'utf8');
async function setup() {
    const udp=new EventEmitter(),timers=new Map(),errors=[];
    udp.bind=()=>{};udp.close=()=>{};
    let sequence=0,hooks,cancelled=0;
    const module={exports:{}};
    vm.runInNewContext(source,{
        module,Buffer,console,
        require(name) {
            if(name==='net')return require('net');
            if(name==='fs')return {
                lstatSync:()=>({isSocket:()=>true}),
                openSync(){const e=Error('absent');e.code='ENOENT';throw e;}
            };
            if(name==='os')return {networkInterfaces:()=>({
                wlan0:[{family:'IPv4',address:'192.0.2.1',netmask:'255.255.255.0'}],
                wlan_bridge:[{family:'IPv4',address:'192.0.2.9',netmask:'255.255.255.248'}],
                'p2p-0':[{family:'IPv4',address:'192.0.2.17',netmask:'255.255.255.248'}]
            })};
            if(name==='dgram')return {createSocket:()=>udp};
            if(name==='./carlife-wireless-session')return {start(){throw Error('Unexpected direct transport');}};
            if(name==='./carlife-auto-reconnect')return {interfaces:['wlan0'],sameIdentity:()=>false,validIdentity:()=>false};
            throw Error(name);
        },
        setTimeout(fn,ms){const id=++sequence;timers.set(id,{fn,ms});return id;},
        clearTimeout:id=>timers.delete(id),clearInterval(){}
    });
    const wireless=module.exports.create({onError:error=>errors.push(error.message),
        startTransport(peer,callbacks){hooks=callbacks;return {cancel(){cancelled++;}};}});
    await wireless.status();
    udp.emit('message',Buffer.from('CarlifeHost'),{address:'192.0.2.2'});
    const available=await wireless.status();assert.equal(available.state,'available');
    wireless.connect(available.phones[0].id);
    return {wireless,timers,errors,get hooks(){return hooks;},get cancelled(){return cancelled;}};
}
(async()=>{
    for (const [peer,budget] of [
        [{interface:'wlan_bridge',address:'192.0.2.10',transport:'factory-p2p-bridge'},42000],
        [{interface:'p2p-0',address:'192.0.2.18'},20000]
    ]) {
        let ends=0;
        const direct=await setup();
        direct.wireless.disconnect();
        direct.wireless.connectDirect(peer,{automatic:true,onEnd:()=>{ends++;}});
        assert.equal(direct.timers.size,1);
        const timeout=Array.from(direct.timers.values())[0];
        assert.equal(timeout.ms,budget,'worker must honor the handoff deadline');
        direct.hooks.video();
        assert.equal(direct.timers.size,0);
        timeout.fn();
        assert.equal(ends,0,'late timer must not close a successful handoff');
        direct.wireless.disconnect();
        assert.equal(ends,1);
        direct.wireless.connectDirect(peer,{automatic:true,onEnd:()=>{ends++;}});
        Array.from(direct.timers.values())[0].fn();
        assert.equal(ends,2,'failed Direct attempt releases exactly once');
        assert.equal(direct.timers.size,0);
        direct.wireless.close();
    }
    console.log('PASS: single Direct deadline for factory bridge and regular P2P, timely release and stale timer');
    const stalled=await setup();assert.equal(stalled.timers.size,1);
    const deadline=Array.from(stalled.timers.values())[0];assert.equal(deadline.ms,30000);
    stalled.hooks.progress('TCP channels ready');assert((await stalled.wireless.status()).message.includes('协商'));
    deadline.fn();assert.equal(stalled.cancelled,1);assert.deepEqual(stalled.errors,['FIRST_FRAME_TIMEOUT']);
    assert((await stalled.wireless.status()).message.includes('已结束等待'));
    const previousHooks=stalled.hooks;
    stalled.wireless.connect((await stalled.wireless.status()).phones[0].id);
    previousHooks.done(true);previousHooks.video();
    assert.equal((await stalled.wireless.status()).state,'connecting');
    assert.equal(stalled.cancelled,1);stalled.wireless.close();
    const playing=await setup();playing.hooks.video();assert.equal(playing.timers.size,0);
    assert.equal((await playing.wireless.status()).state,'connected');assert.equal(playing.errors.length,0);playing.wireless.close();
    const stopped=await setup();stopped.wireless.disconnect();assert.equal(stopped.timers.size,0);
    assert.equal(stopped.cancelled,1);assert.equal(stopped.errors.length,0);stopped.wireless.close();
    const denied=await setup();denied.hooks.error('PHONE_AUTH_REJECTED');denied.hooks.done(true);
    assert((await denied.wireless.status()).message.includes('认证'));denied.wireless.close();
    const refused=await setup();refused.hooks.error('ECONNREFUSED');refused.hooks.done(true);
    assert((await refused.wireless.status()).message.includes('未开放'));refused.wireless.close();
    const lost=await setup();lost.hooks.error('EHOSTUNREACH');lost.hooks.done(true);
    assert((await lost.wireless.status()).message.includes('Wi-Fi'));lost.wireless.close();
    console.log('PASS: first-frame deadline, stage feedback, successful-frame cancellation, manual disconnect and authentication failure feedback');
})().catch(error=>{console.error(error);process.exitCode=1;});
