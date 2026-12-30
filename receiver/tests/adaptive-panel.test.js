'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {centerMode, displayReader} = require('../src/carlife-display');
const panel = require('../../app/src/wireless-panel');
const src = fs.readFileSync(path.join(__dirname, '../../app/src/app.js'), 'utf8');
const settle = () => new Promise(done => setImmediate(done));

async function displays() {
    const scene = 'screen 4\n\tmode:   1920x720@60.0\n\tlayers: 415 200 100\n' +
        'screen 9\n mode: 360x208@60.0\n layers: 300\nlayer 1\n mode: 1200x600\n';
    const other = 'screen 0\n mode: 1440x540@59.9\n layers: 71 72\n';
    assert.deepStrictEqual(centerMode(scene), {width: 1920, height: 720});
    assert.deepStrictEqual(centerMode(other), {width: 1440, height: 540});
    assert.deepStrictEqual(centerMode(other + scene), {width: 1920, height: 720});
    assert.strictEqual(centerMode(other + other), null);
    assert.strictEqual(centerMode('screen 1\n mode: 360x208@60.0\n layers: 200 100\n'), null);
    assert.strictEqual(centerMode('invalid'), null);
    let probes = 0, clock = 0;
    const read = displayReader((file, args, opt, cb) => {
        assert.strictEqual(file, '/usr/bin/ivi-control');
        assert.deepStrictEqual(args, ['scene']);
        assert(opt.timeout <= 750);
        ++probes;
        setImmediate(() => cb(probes === 2 ? Error('not ready') : null, probes === 1 ? scene : other));
    }, () => clock);
    const results = await Promise.all([read(), read(), read()]);
    assert(results.every(m => m.width === 1920));
    assert.strictEqual(probes, 1);
    clock += 16000;
    assert.strictEqual(await read(), null);
    clock += 3100;
    assert.strictEqual((await read()).width, 1440);
    assert.strictEqual(probes, 3);
}

async function launch(width, height, scenario, split) {
    const id8 = scenario === 'ID8';
    const uuid = 'test-entry';
    const controls = {}, pages = {}, labels = {}, visible = {}, errors = [];
    const actions = [], opens = [];
    let app, mapped, display = {width, height};
    let state = {state: 'searching', canConnect: false, phones: []};
    const api = {
        async wake() {},
        async display() {
            if (scenario === 'not ready') throw Error('receiver is starting');
            return display;
        },
        async status() { return {wireless: state}; },
        automatic: {status: () => ({enabled: true}), toggle: () => actions.push('auto')},
        async connect(mode, id) { actions.push(id); state = {state: 'connecting', canDisconnect: true}; },
        async disconnect() { actions.push('cancel'); state = {state: 'searching', phones: []}; }
    };
    const layout = {9:'Title', 10:'Status', 11:'Action1', 12:'Action2', 13:'Action3',
        14:'Action4', 15:'Action5', 16:'Action6', 22:'Hint', 24:'Author', 25:'Repository'};
    for (const offset of id8 ? [0] : [0, 100]) {
        const pageName = offset ? 'CarLifeWirelessSplit' : 'CarLifeWireless';
        pages[pageName] = Object.assign(new EventEmitter(), {offset, async updateResources() {}});
        const fields = Object.assign({}, layout, offset ? {18:'PhonePreview', 21:'HintHeader', 23:'DevicesHeader'} : {});
        for (const [local, name] of Object.entries(fields)) {
            if (name === 'PhonePreview' && scenario === 'missing') continue;
            const id = offset + Number(local);
            controls[(offset ? 'Split' : '') + name] = Object.assign(new EventEmitter(), {
                id,
                async setValue(row, cell, value) { labels[id] = value; },
                async setProperty(key, value) { visible[id] = value; }
            });
        }
    }
    const rhmi = {
        getByName: name => pages[name] || controls[name],
        async mapEntryState(entry, page) { assert.strictEqual(entry, uuid); mapped = page; },
        async flush() {},
        async openEntryState(entry) {
            assert.strictEqual(entry, uuid);
            opens.push(mapped.offset);
        },
        async closeState() {}
    };
    if (scenario !== 'component API') rhmi.rhmiApplicationProxy = {
        async update(packet) {
            for (const item of packet.updatePackage) {
                const row = item.dataModelUpdate || item.propertyUpdate;
                const id = row.componentId;
                assert(Object.values(controls).some(c => c.id === id), 'unmapped control ' + id);
                assert.strictEqual(id >= 100, mapped.offset === 100);
                if (scenario === 'reject state' && id >= 100) return {RemoteError: 8};
                if (row.propertyMap) {
                    visible[id] = row.propertyMap.get(2).get(0).unsignedInteger32Value.value;
                    continue;
                }
                const cell = row.dataModel[1];
                if (id === 118) {
                    assert.strictEqual(packet.updatePackage.length, 1);
                    assert.strictEqual(cell.get(3).stringUtf8Value, 'Graphic');
                    if (scenario === 'no graphic') return {RemoteError: 19};
                    if (scenario === 'slow graphic') return new Promise(() => {});
                    labels[id] = cell.get(0).unsignedInteger32Value.value;
                } else {
                    const type = id8 && id >= 11 && id <= 16 ? 'PrimaryText' : 'Text';
                    assert.strictEqual(cell.get(3).stringUtf8Value, type);
                    labels[id] = cell.get(0).stringUtf8Value;
                }
            }
            return {RemoteError: 0};
        }
    };
    class OnlineApp extends EventEmitter {
        constructor() {
            super();
            app = this;
            if (scenario === 'install') this.startReason = 'CONFIG_STATE';
            else this.rhmiApplication = rhmi;
        }
        async getRhmiApplication() { throw Error('No window during installation'); }
        async start() {}
        async getEntryPoints() { return [{getDescription: () => ({uuid}), async init() {}}]; }
        getLastExecutedEntryPointUuid() { return uuid; }
        async initialized() { this.ready = true; }
        async registerActive() {}
        async registerHmiVisible() {}
        async unregisterHmiVisible() {}
    }
    const env = {Map, Promise, process: {env:{}, getuid: () => 0}, console: {error: e => errors.push(e)},
        require(name) {
            if (name.endsWith('/sdk/platform.json')) return {hmi: id8 ? 'ID8' : 'ID7'};
            if (name.endsWith('/sdk')) return {OnlineApp};
            if (name === 'module') return {Module: {_initPaths() {}}};
            if (name === 'fs') return {appendFileSync() {}};
            if (name === './wireless-panel') return panel;
            if (name === './app-backend') return {createAppBackend: () => api};
            throw Error(name);
        }};
    async function press(index, label) {
        const id = mapped.offset + 10 + index;
        assert(visible[id] && labels[id] === label, 'button ' + index + ' expected ' + label);
        controls[(mapped.offset ? 'Split' : '') + 'Action' + index].emit('action');
        await settle();
    }
    try {
        vm.runInNewContext(src, env);
        await settle();
        assert.strictEqual(app.ready, true, errors.join(','));
        if (scenario === 'install') {
            assert.deepStrictEqual(opens, []);
            assert.deepStrictEqual(errors, []);
            return;
        }
        const offset = split ? 100 : 0;
        assert.deepStrictEqual(opens, [offset], scenario + ' ' + errors.join(','));
        assert.strictEqual(labels[offset + 10], '正在搜索设备…');
        if (split) {
            assert.strictEqual(labels[123], '附近设备');
            if (!scenario.includes('graphic')) assert.strictEqual(labels[118], 0x50000ea6);
        }
        await press(2, '使用说明');
        assert.strictEqual(labels[offset + 9], '使用说明');
        state = {state: 'available', canConnect: true, phones: [{id:'phone-22', name:'samsung SM-S9480'}]};
        await press(2, '返回连接页');
        assert(!visible[offset + 10]);
        await press(2, 'samsung SM-S9480');
        await press(2, '取消连接');
        assert.deepStrictEqual(actions, ['phone-22', 'cancel']);
        assert.strictEqual(labels[offset + 10], '正在搜索设备…');
        if (scenario === 'resize') {
            for (const [w, h, target] of [[1280,480,0],[1920,720,100],[1280,480,0]]) {
                mapped.emit('visible', {visible: false});
                display = {width: w, height: h};
                await app.openPanel(uuid);
                assert.strictEqual(mapped.offset, target);
                await press(2, '使用说明');
                assert.strictEqual(labels[target + 9], '使用说明');
                await press(2, '返回连接页');
            }
        }
        if (scenario === 'no graphic') {
            assert(errors.some(e => e.includes('returned 19')));
            mapped.emit('visible', {visible: false});
            await app.openPanel(uuid);
            assert.strictEqual(mapped.offset, 0);
            await press(2, '使用说明');
        }
        else if (scenario === 'reject state') assert(errors.some(e => e.includes('returned 8')));
        else assert.deepStrictEqual(errors, []);
    } finally {
        if (app && app.panel) app.panel.leave();
    }
}

(async () => {
    await displays();
    const cases = [
        [1920,720,'install',false],
        [1920,720,'resize',true], [1440,540,'small split',true], [1280,480,'compact',false],
        [1920,960,'square',false], [1920,720,'ID8',false], [1920,720,'missing',false],
        [1920,720,'component API',false], [1920,720,'not ready',false],
        [1920,720,'reject state',false], [1920,720,'no graphic',true], [1920,720,'slow graphic',true]
    ];
    for (const args of cases) await launch(...args);
    console.log('PASS: live display parser, 12 app scenarios, config startup, ID7/ID8, resize, optional artwork, actions and cancellation');
})().catch(e => { console.error(e); process.exitCode = 1; });
