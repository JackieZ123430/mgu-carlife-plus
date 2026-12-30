 'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {createSelector} = require('../../app/src/selector');
const {attachWirelessPanel, layoutXml} = require('../../app/src/wireless-panel');
const cancelText = String.fromCharCode(0x53d6,0x6d88,0x8fde,0x63a5);
function fixture(state) {
    const frames = [], calls = [];
    const backend = {async status() {return {wireless: state};}, async connect() {},
        async disconnect() {calls.push('disconnect'); Object.assign(state,
            {state: 'searching', canDisconnect: false, canConnect: false, phones: []});},
        async bluetoothAudio(){calls.push('bluetoothAudio');},
        async openFactory() {calls.push('projection');}};
    const selector = createSelector({render: value => frames.push(value), async dismiss() {
        calls.push('dismiss'); selector.leave();
    }}, backend, 100000);
    return {selector, backend, calls, last: () => frames[frames.length - 1]};
}
(async () => {
    // The Store packages the XML on disk. The JS renderer uses the same IDs.
    const packaged = fs.readFileSync(path.join(__dirname, '../../app/src/wireless.xml'), 'utf8');
    assert.strictEqual(packaged.trim(), layoutXml.trim(), 'Renderer and packaged ID7 layout differ');
    for (const phase of ['searching','available']) {
        const state = {state: phase, canConnect: phase === 'available', phones: [{id:'1',name:'Phone'}]};
        const test = fixture(state); await test.selector.openWireless();
        assert.deepEqual(test.last().rows.filter(x => x.kind !== 'back').map(x => x.label), phase==='available'?['Phone','使用说明']:['使用说明']);
        test.selector.leave();
    }
    for (const phase of ['connected','connecting']) {
        const test = fixture({state:phase,canDisconnect:true});await test.selector.openWireless();
        const audio=test.last().rows.find(x=>x.label==='切换到手机蓝牙音频');
        assert.equal(!!audio,phase==='connected');
        if(audio){await audio.run();assert.equal(test.calls.pop(),'bluetoothAudio');}
        assert(test.last().rows.some(x=>x.label===(phase==='connected'?'断开连接':cancelText)));
        await test.last().rows.find(x=>x.kind==='cancel').run();
        assert.deepEqual(test.calls,['disconnect']);assert.equal(test.last().phase,'searching');test.selector.leave();
    }
    const busy=fixture({state:'available',canConnect:true,phones:[{id:'1',name:'Phone'}]});let complete;
    busy.backend.connect=()=>new Promise(r=>{complete=r;});await busy.selector.openWireless();
    const pending=busy.last().rows.find(x=>x.label==='Phone').run();
    assert.equal(busy.last().phase,'connecting');
    await busy.last().rows.find(x=>x.kind==='cancel').run();complete();await pending;
    assert.equal(busy.last().phase,'searching');assert.deepEqual(busy.calls,['disconnect']);busy.selector.leave();
    for(const buttonCell of ['Text','PrimaryText']) for(const phase of ['searching','connected']) {
        const updates=[];const panel=await attachWirelessPanel({buttonCell,async subscribe(){},async callMethod(name,args){
            if(name==='update')updates.push(...args.updatePackage);return {RemoteError:'STATUS_OK'};
        }},{async status(){return {wireless:{state:phase,canDisconnect:phase==='connected'}};}},e=>{throw e;});
        await panel.open();
        const guide=updates.filter(x=>x.dataModelUpdate&&x.dataModelUpdate.componentId===22).pop().dataModelUpdate.dataModel[1].get(0).stringUtf8Value;
        const first=updates.find(x=>x.dataModelUpdate&&x.dataModelUpdate.componentId===11);
        assert.strictEqual(first.dataModelUpdate.dataModel[1].get(3).stringUtf8Value,buttonCell);
        assert.equal(guide,phase==='connected' ? '无线投屏' : '请在手机上打开 CarLife+');
        assert(!guide.includes('ADB'));assert(!guide.includes('\\u'));
        const status=updates.filter(x=>x.propertyUpdate&&x.propertyUpdate.componentId===10).pop();
        assert.equal(status.propertyUpdate.propertyMap.get(2).get(0).unsignedInteger32Value.value,1);
        await panel.close();
    }
    assert(layoutXml.includes('LT_State_Wide'));assert(!layoutXml.includes('ContentPreview'));
    console.log('PASS: search without cancel, active-session cancellation, stale-connect guard, original public layout, visible search status and help entry');
})().catch(e=>{console.error(e);process.exitCode=1;});
