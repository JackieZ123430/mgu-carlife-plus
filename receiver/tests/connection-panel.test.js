'use strict';
const assert = require('assert');
const {createSelector} = require('../../app/src/selector');
const {attachWirelessPanel} = require('../../app/src/wireless-panel');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(state) {
    const frames = [], calls = [];
    let selector;
    const backend = {
        async status() { return {wireless: state}; },
        async disconnect() { calls.push('disconnect'); },
        async openFactory() { calls.push('projection'); },
        async connect() {},
        automatic: {status: () => undefined}
    };
    selector = createSelector({render: frame => frames.push(frame), async dismiss() {
        calls.push('dismiss'); selector.leave();
    }}, backend, 100000);
    return {selector, backend, frames, calls, last: () => frames[frames.length - 1]};
}
(async () => {
    const connected = fixture({state: 'connected', name: 'Samsung', canDisconnect: true,
        message: '无线视频会话运行中'});
    await connected.selector.openWireless();
    assert.equal(connected.last().phase, 'connected');
    assert(connected.last().message.includes('已连接'));
    assert(!connected.frames.some(frame => frame.phase === 'searching'));
    assert.deepEqual(connected.calls, []);
    assert(connected.last().rows.some(row => row.label === '断开连接'));
    await connected.last().rows.find(row => row.label === '返回 CarLife 画面').run();
    assert.deepEqual(connected.calls, ['dismiss', 'projection']);

    for (const state of [
        {state: 'searching', phones: []},
        {state: 'connecting', canDisconnect: true},
        {state: 'available', canConnect: true, phones: [{id: '1', name: 'Samsung'}]}
    ]) {
        const test = fixture(state);
        await test.selector.openWireless();
        await test.last().rows.find(row => row.label === '取消').run();
        assert.deepEqual(test.calls, ['disconnect', 'dismiss']);
        test.selector.leave();
    }

    const help = fixture({state: 'searching', phones: []});
    await help.selector.openWireless();
    assert(!help.last().rows.some(row => row.label === '配对 BMW 蓝牙'));
    await help.last().rows.find(row => row.label === '使用说明').run();
    assert.equal(help.last().page, 'help');
    await help.last().rows.find(row => row.label === '下一页').run();
    assert(help.last().message.includes('应用商店'));
    await help.last().rows.find(row => row.label === '返回连接页').run();
    assert.equal(help.last().phase, 'searching');help.selector.leave();

    const {create: makeAutomatic} = require('../src/carlife-auto-reconnect');
    let request;
    const automatic = makeAutomatic({file: require('path').join(require('os').tmpdir(), 'carlife-cancel-' + process.pid),
        wireless: {}, connectDirect: async () => {}, log() {},
        connect(id, options) { request = options; }});
    automatic.connectManually('phone');
    assert.equal(request.allowed(), true);
    automatic.pause();
    assert.equal(request.allowed(), false);
    automatic.close();

    const busy = fixture({state: 'available', canConnect: true,
        phones: [{id: '1', name: 'Samsung'}]});
    let complete;
    busy.backend.connect = () => new Promise(resolve => { complete = resolve; });
    await busy.selector.openWireless();
    const frame = busy.last();
    const pendingConnect = frame.rows.find(row => row.label === 'Samsung').run();
    await frame.rows.find(row => row.kind === 'cancel').run();
    complete(); await pendingConnect;
    assert.deepEqual(busy.calls, ['disconnect', 'dismiss']);
    assert.equal(busy.last().phase, 'cancelling');

    // The RHMI adapter must retain a cancel control when more than six rows exist.
    let notification; const updates = [];
    const remote = {
        async subscribe(options) { notification = options.onReceive; },
        async callMethod(name, args) { updates.push({name, args}); return {RemoteError: 'STATUS_OK'}; }
    };
    const phones = Array.from({length: 10}, (_, i) => ({id: String(i), name: 'Phone ' + i}));
    const panel = await attachWirelessPanel(remote, {
        async status() { return {wireless: {state: 'available', canConnect: true, phones}}; },
        async disconnect() {}, automatic: {status: () => undefined}
    }, error => { throw error; });
    await panel.open(); await flush();
    const text = updates.filter(x => x.name === 'update').flatMap(x => x.args.updatePackage)
        .filter(x => x.dataModelUpdate).map(x => x.dataModelUpdate.dataModel[1].get(0).stringUtf8Value);
    assert(text.includes('取消'));
    assert(!text.includes('正在搜索设备…'));
    assert(notification);
    await panel.close();
    console.log('PASS: connected entry, search/connect cancellation, cancellation during pending connect and visible cancel control');
})().catch(error => { console.error(error); process.exitCode = 1; });
