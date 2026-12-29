'use strict';
const assert = require('assert');
const {create} = require('../src/carlife-media-source');
const {createMediaState} = require('../src/wireless-worker');
const config = require('../platform/native-menu-config.json').configs;
const idle = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
    const phone = {uniqueID:9, friendlyName:'vivo X500 Pro Max', connectedTechnologies:['BT'],active:['BT_AUDIO']};
    const entry = {iconKind:'BLUETOOTH', id:'89912345678912123',name:phone.friendlyName,enabled:true};
    const menu = {sink:'FRONT', selectedEntryId:'71', menuEntries:[
        {id:'71', iconKind:'USB', enabled:true}, {id:'75',iconKind:'MIRACAST',enabled:true}, entry
    ]};
    const session = {since:0, name:'vivo V2602A'};
    const f = {session, menu, entry, phone, devices:[phone], calls:[], now:2200, state:'PLAYER_STATE_PLAY',
        current:session, count:0};
    const proxy = async (key,instance) => {
        assert(config[key].instances[instance]);
        return {
            async getValue(field) {
                assert(config[key].fields[field]);
                if (field==='menu') {
                    if (++f.count===2 && f.onRead) f.onRead();
                    return menu;
                }
                if (field==='playerState') return instance==='ExternalDeviceBtB' ? f.state : 'PLAYER_STATE_UNKNOWN';
                return {deviceId:9, name:'vivo X500 Pro Max'};
            },
            async callMethod(method,args) {
                assert(config[key].methods[method]);
                f.calls.push([instance,method,args.id]); menu.selectedEntryId = args.id;
                if (f.onSwitch) f.onSwitch();
            }
        };
    };
    const media = create({proxy,peer:async()=>f.peer,devices:async()=>f.devices,current:()=>f.current,now:()=>f.now,log:()=>{}});
    f.tick=async(data={})=>{media.observe(session,data);await idle();};
    f.manual=media.manual;
    return f;
}

(async()=>{
    for (const mode of ['selected','late','radio','paused','replaced','usb','mute','conflict','empty','noFocus']) {
        const x = fixture();
        x.phone.connectedTechnologies=['WIFI_AP']; x.phone.active=[];
        x.entry.iconKind='SMARTPHONE';
        Object.assign(x.menu.menuEntries[0],{iconKind:'UNDEFINED',name:'百度CarLife音乐'});
        let recovered=0;
        x.session.transport={confirmMusicSource(){ ++recovered; }};
        const sample = createMediaState();
        const stats={musicRouteState:-1,oemMusicRouteState:4,musicRouteOwned:false,
            musicConfigured:false,musicFocusRequested:true,musicAnnounced:false,musicLastDrop:'unconfigured',
            musicForwarded:0,musicPaused:false};
        if(mode==='late') x.now=68000;
        if(mode==='radio') x.menu.menuEntries[0].name='收音机';
        if(mode==='paused') stats.musicPaused=true;
        if(mode==='noFocus') stats.musicFocusRequested=false;
        if(mode==='conflict') x.devices.push({active:[2]});
        if(mode==='usb') x.devices.push({active:[50],connectedTechnologies:[4]});
        if(mode==='replaced') x.onRead=()=>{x.current=null;};
        if(mode==='mute') x.onRead=()=>{x.session.paused=true;};
        await x.tick(sample(stats,{packets:mode==='empty'?0:6350,position:10}));
        assert.strictEqual(recovered,['selected','late'].includes(mode)?1:0,
            'OEM connected without BT must be confirmed only on the current CarLife front source: '+mode);
        assert(!x.calls.length,'do not use FM or BT to open a native route');
        await x.tick(sample(stats,{packets:mode==='empty'?0:6350,position:12}));
        assert(recovered<=1,'stale PCM must not trigger another claim');
    }
    for(const kind of ['SMARTPHONE',13]) {
        for(const mode of ['one','wifi','mismatch','duplicate','twoPhones','disabled']) {
            const x=fixture(); x.entry.iconKind=kind;
            if(mode==='wifi') { x.phone.active=[]; x.phone.connectedTechnologies=['WIFI_AP']; }
            if(mode==='mismatch') x.entry.name='other';
            if(mode==='duplicate') x.menu.menuEntries.push(Object.assign({},x.entry,{id:'101'}));
            if(mode==='twoPhones') x.devices.push(Object.assign({},x.phone,{uniqueID:10}));
            if(mode==='disabled') x.entry.enabled=false;
            await x.tick();
            assert.strictEqual(x.calls.length,mode==='one'?1:0,'SMARTPHONE '+mode);
        }
        const noBluetooth = fixture();
        noBluetooth.entry.iconKind=kind;
        noBluetooth.phone.connectedTechnologies=['WIFI_AP'];
        noBluetooth.phone.active=[];
        await assert.rejects(()=>noBluetooth.manual(),/BT_SOURCE_UNAVAILABLE/);
        assert(!noBluetooth.calls.length);
    }
    console.log('PASS: preselected CarLife music without Bluetooth, manual source, USB and guarded smartphone rows');
    const f=fixture();
    await f.tick(); await f.tick();
    assert.deepStrictEqual(f.calls,[['HMI_CID','selectMenuEntry',f.entry.id]]);
    for(const change of [
        x=>x.menu.sink='FOND_LEFT', x=>x.menu.selectedEntryId=x.entry.id,
        x=>x.entry.enabled=false, x=>x.entry.name='another phone',
        x=>x.devices.push(x.phone), x=>x.menu.menuEntries.push(x.entry),
        x=>x.phone.active.push('CARPLAY'), x=>x.now=45000, x=>x.now=100,
        x=>x.onRead=()=>{x.current=null;}, x=>x.onRead=()=>{x.menu.selectedEntryId='88';},
        x=>x.onRead=()=>{x.entry.enabled=false;}, x=>x.state='PLAYER_STATE_PAUSE'
    ]) {
        const x=fixture(); change(x); await x.tick(); assert.equal(x.calls.length,0,String(change));
    }
    function videoCase() {
        const x = fixture();
        x.phone.friendlyName = x.entry.name = '宝宝巴士';
        x.menu.menuEntries[0].name = '百度CarLife音乐';
        x.state = 'PLAYER_STATE_UNKNOWN';
        return x;
    }
    const alias = videoCase();
    await alias.tick({nativeMusic:true,position:1});
    await alias.tick({nativeMusic:false,position:3});
    assert(!alias.calls.length);
    await alias.tick({nativeMusic:false,position:5});
    assert.equal(alias.calls.length,1,'stale PCM and Bluetooth alias must not block fallback');
    for (const change of [x=>x.devices.push(x.phone), x=>x.menu.menuEntries[0].name='收音机',
        x=>x.session.bluetoothAddress='02:00:00:00:01:01', x=>x.phone.active.push('ANDROID_AUTO')]) {
        const x=videoCase(); change(x);
        await x.tick({position:1}); await x.tick({position:3}); await x.tick({position:5});
        assert(!x.calls.length,String(change));
    }
    for (const data of [{paused:true},{nativeMusic:true},{}]) {
        const x=videoCase();
        for(const pos of [1,3,5]) await x.tick({...data,position:data.paused||data.nativeMusic?pos:1});
        assert(!x.calls.length);
    }
    for (const name of ['百度CarLife音乐','收音机']) {
        const x=videoCase(); x.now=62000; x.menu.menuEntries[0].name=name;
        for (const position of [1000,3000,5000]) await x.tick({position});
        assert.equal(x.calls.length,name==='收音机'?0:1);
    }
    const gap = videoCase();
    gap.state='PLAYER_STATE_PLAY';
    for (const position of [1,3,5]) await gap.tick({position,routePending:true});
    assert.strictEqual(gap.calls.length,0,'do not select Bluetooth during track/voice grace');
    await gap.tick({position:7,nativeMusic:true});
    assert.strictEqual(gap.calls.length,0);
    const late = videoCase();
    late.now=65000; late.entry.enabled=false;
    for(const position of [0,2,4]) await late.tick({position});
    late.entry.enabled=true;
    await late.tick({position:6});
    assert.equal(late.calls.length,1,'BT menu appeared one poll late');
    const initial = videoCase();
    initial.menu.selectedEntryId='75';
    await initial.tick({position:0});
    initial.menu.selectedEntryId='71';
    await initial.tick({position:2}); await initial.tick({position:4});
    assert.equal(initial.calls.length,1,'CarLife becomes the initial source after first play');
    for (const mode of ['connected','stuck','retryFailed','stale']) {
        const state=createMediaState();
        const x=videoCase();
        x.state='PLAYER_STATE_PLAY';
        const stats={musicConfigured:true,musicFocusRequested:true,musicAnnounced:true,
            musicRouteState:1,musicLastDrop:'route',musicRetries:0,musicForwarded:0};
        const sample=async (packets,position)=>x.tick(state(stats,{packets,position}));
        await sample(12,0);
        assert(!x.calls.length,'initial music PCM should have priority');
        if (mode==='stale') {
            await sample(12,2);
            assert.equal(x.calls.length,1,'stale route failure must not block Bluetooth');
            continue;
        }
        stats.musicRetries=1;
        await sample(32,2);
        if (mode!=='stuck') stats.musicRetries=2;
        await sample(49,4);
        assert(!x.calls.length,'do not race the final asynchronous connection');
        if (mode==='connected') {
            stats.musicRouteState=4; stats.musicForwarded=22; stats.musicLastDrop='none';
        }
        await sample(72,6);
        assert.equal(x.calls.length,mode==='connected'?0:1,mode);
    }
    const early=videoCase();
    early.state='PLAYER_STATE_PLAY';
    early.session.transport={playbackGuard:()=>1};
    early.onSwitch=()=>{early.menu.selectedEntryId='71';throw Error('early timeout');};
    for (const position of [0,2,4]) { await early.tick({position}); early.now+=2200; }
    assert.equal(early.calls.length,2,'retry only after first confirmed progress');

    const retryCases = ['ignored', 'timeout', 'otherSource', 'input', 'muted', 'paused', 'native',
        'lateSuccess', 'device', 'expired', 'stop', 'disconnected'].map(mode => {
        const x=videoCase();
        x.session.lastPosition=0;
        x.session.advances=2;
        x.token=1;
        x.session.transport={playbackGuard:()=>x.token};
        x.onSwitch=()=>{
            x.menu.selectedEntryId='71'; // the HMI accepted the request but left CarLife selected
            if (mode==='timeout') throw Error('selectMenuEntry timed out');
        };
        x.mode=mode;
        return x;
    });
    await Promise.all(retryCases.map(x=>x.tick({position:2})));
    await new Promise(resolve=>setTimeout(resolve,600));
    await Promise.all(retryCases.map(async x=>{
        x.now+=800;
        await x.tick({position:3});
        assert.equal(x.calls.length,1,'do not repeat while the menu is settling');
        x.now+=x.mode==='expired'?14000:2200;
        if (x.mode==='otherSource') x.menu.selectedEntryId='75';
        if (x.mode==='input') x.token++;
        if (x.mode==='muted') x.token=0;
        if (x.mode==='lateSuccess') x.menu.selectedEntryId=x.entry.id;
        if (x.mode==='device') x.phone.uniqueID=15;
        if (x.mode==='disconnected') x.current=null;
        await x.tick({position:5,paused:x.mode==='paused',nativeMusic:x.mode==='native',routePending:x.mode==='stop'});
    }));
    await new Promise(resolve=>setTimeout(resolve,600));
    for (const x of retryCases) {
        x.now+=2400;
        await x.tick({position:7});
        assert.equal(x.calls.length,['ignored','timeout'].includes(x.mode)?2:1,'bounded retry: '+x.mode);
    }

    // On entry Bluetooth can be selected before CarLife claims the front source.
    const warm = videoCase();
    warm.menu.selectedEntryId=warm.entry.id;
    await warm.tick({position:0});
    warm.menu.selectedEntryId='71';
    for (const position of [2,4,6]) await warm.tick({position});
    assert.equal(warm.calls.length,1,'startup Bluetooth selection must not disarm the first CarLife play');

    for (const field of ['active','configured']) {
        const numeric=videoCase();
        numeric.phone.connectedTechnologies=[1];
        numeric.phone.active=[];
        numeric.phone[field]=[5];
        numeric.entry.iconKind=14;
        numeric.menu.sink=0;
        for (const position of [0,2,4]) await numeric.tick({position});
        assert.strictEqual(numeric.calls.length,1,'numeric factory Bluetooth and BT_AUDIO: '+field);
    }
    for (const active of [2,3,40,'CARPLAY','ANDROID_AUTO','MIRACAST']) {
        const other=videoCase();
        other.devices.push({active:[active]});
        for (const position of [0,2,4]) await other.tick({position});
        assert.strictEqual(other.calls.length,0,'do not take audio from another projection: '+active);
    }
    const usb=videoCase();
    usb.devices.push({present:true,connectedTechnologies:[4],active:[50]});
    for (const position of [0,2,4]) await usb.tick({position});
    assert.strictEqual(usb.calls.length,0,'USB CarLife wins while the wireless worker exits');
    console.log('PASS: numeric Bluetooth roles, other projection protection and USB takeover');

    // A warm restart can report Bluetooth as selected for several seconds of
    // progress before the native CarLife music announcement changes the menu.
    const delayed=videoCase();
    delayed.session.transport={playbackGuard:()=>1};
    delayed.menu.selectedEntryId=delayed.entry.id;
    for (const position of [0,2,4,6]) {
        await delayed.tick({position});
        delayed.now+=2200;
    }
    assert.strictEqual(delayed.calls.length,0);
    delayed.menu.selectedEntryId='71';
    await delayed.tick({position:8});
    assert.strictEqual(delayed.calls.length,1,'warm boot: recover after late source change to CarLife');
    for (const mode of ['input','expired','muted','pcm','paused','otherPhone','otherSource','sameSource']) {
        const x=videoCase();
        x.token=7;
        x.session.transport={playbackGuard:()=>x.token};
        x.menu.selectedEntryId=x.entry.id;
        for (const position of [0,2,4]) {await x.tick({position}); x.now+=2200;}
        if (mode==='input') x.token++;
        if (mode==='expired') x.now+=12000;
        if (mode==='muted') x.token=0;
        if (mode==='otherPhone') x.phone.uniqueID=19;
        if (mode!=='sameSource') x.menu.selectedEntryId=mode==='otherSource'?'75':'71';
        await x.tick({position:6,nativeMusic:mode==='pcm',paused:mode==='paused'});
        assert.strictEqual(x.calls.length,0,'warm boot guard: '+mode);
    }
    const bounced=videoCase();
    bounced.session.transport={playbackGuard:()=>3};
    for (const position of [0,2,4]) {await bounced.tick({position}); bounced.now+=2200;}
    await new Promise(resolve=>setTimeout(resolve,600));
    assert.strictEqual(bounced.menu.selectedEntryId,bounced.entry.id);
    await bounced.tick({position:6});
    bounced.now+=2200;
    bounced.menu.selectedEntryId='71';
    await bounced.tick({position:8});
    assert.strictEqual(bounced.calls.length,2,'the HMI confirmed Bluetooth then reverted to CarLife');
    await new Promise(resolve=>setTimeout(resolve,600));
    bounced.now+=2200;
    bounced.menu.selectedEntryId='71';
    await bounced.tick({position:10});
    assert.strictEqual(bounced.calls.length,2,'never alternate sources indefinitely');
    console.log('PASS: warm restart, delayed CarLife source changes, bounded recovery and driver override');

    const cases = ['pause','stillPlaying','muted','disconnect','changed','manualPause','newDevice'];
    const switches = cases.map(mode => {
        const x=videoCase();
        x.session.advances=2;
        x.session.lastPosition=1;
        x.state='PLAYER_STATE_PLAY';
        x.resumes=0;
        x.session.transport={playbackGuard:()=>mode==='muted'?0:1,resumeAfterSwitch:()=>++x.resumes};
        x.onSwitch=()=>{
            if(mode!=='stillPlaying') x.state='PLAYER_STATE_PAUSE';
            if(mode==='disconnect') x.current=null;
            if(mode==='changed') x.menu.selectedEntryId='75';
            if(mode==='manualPause') x.session.paused=true;
            if(mode==='newDevice') x.devices=[];
        };
        return x;
    });
    await Promise.all(switches.map(x=>x.tick({position:3})));
    await assert.rejects(()=>switches[0].manual(),/BT_SOURCE_UNAVAILABLE/);
    await new Promise(resolve=>setTimeout(resolve,650));
    assert.deepStrictEqual(switches.map(x=>x.resumes),[1,0,0,0,0,0,0]);
    const pcm=fixture();await pcm.tick({nativeMusic:true});await pcm.tick();assert(!pcm.calls.length);
    const paused=fixture();await paused.tick({paused:true});assert(!paused.calls.length);
    const choice=fixture();choice.state='PLAYER_STATE_UNKNOWN';await choice.tick();
    choice.menu.selectedEntryId='70';choice.state='PLAYER_STATE_PLAY';await choice.tick();assert(!choice.calls.length);
    const focus=fixture();focus.session.name=focus.phone.friendlyName;focus.state='PLAYER_STATE_UNKNOWN';await focus.tick({focus:true});
    assert(!focus.calls.length);await focus.tick({focus:true});assert.equal(focus.calls.length,1);
    const other=fixture();other.session.name='Samsung';other.state='PLAYER_STATE_UNKNOWN';
    await other.tick({focus:true});await other.tick({focus:true});assert(!other.calls.length);
    const linked=fixture();linked.session.bluetoothAddress='02:00:00:00:01:01';
    linked.peer={connected:true,names:['other phone']};await linked.tick();assert(!linked.calls.length);
    const manual=fixture();manual.state='PLAYER_STATE_UNKNOWN';await manual.tick();await manual.manual();
    assert.equal(manual.calls.length,1);
    const ambiguous=fixture();ambiguous.devices.push(ambiguous.phone);
    await assert.rejects(()=>ambiguous.manual(),/BT_SOURCE_UNAVAILABLE/);
    assert(!ambiguous.calls.length);
    console.log('PASS: first play, native route priority, bounded retry, guarded resume, delayed BT menu, source handoff, BT alias, stale PCM, delayed play, paused and stationary progress, dynamic front BT source, single switch, manual fallback, active PCM, source changes and cancellation');
})().catch(e=>{console.error(e);process.exitCode=1;});
