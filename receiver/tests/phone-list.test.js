'use strict';

const assert = require('assert');
const {createSelector, fitLabel, phoneLabels} = require('../../app/src/selector');

function fixtures(count, auto, rememberNext) {
    const events = [];
    const phones = Array.from({length: count}, (_, i) => ({
        id: String(i + 1), name: 'Phone ' + (i + 1), canRemember: (i % 3 !== 0)
    }));
    const state = {state: 'available', phones, canConnect: true, message: '选择要连接的手机'};
    const backend = {
        status: async () => ({wireless: state}),
        automatic: auto ? {status: () => ({enabled: !rememberNext, rememberNext})} : null,
        connect: async (_, id) => {events.push(id);},
        openFactory: async () => events.push('show')
    };
    let frame;
    const selector = createSelector({
        render: m => { frame = m; }, dismiss: async () => events.push('dismiss')
    }, backend, 100000);
    return {selector, backend, state, events, frame: () => frame};
}

async function exercise(count, auto, rememberNext) {
    const f = fixtures(count, auto, rememberNext);
    try {
        await f.selector.openWireless();
        const seen = [];
        for (let page = 0; page < 16; ++page) {
            const rows = f.frame().rows.filter(r => r.kind !== 'back');
            assert(rows.length <= 6 && rows.some(r => r.label === '使用说明'));
            const phones = rows.filter(r => r.kind === 'phone');
            for (const phone of phones) seen.push(phone.label);
            const more = rows.find(r => r.label.startsWith('更多手机'));
            if (!more) break;
            await more.run();
            // Stale events from the previous page must not dial another phone.
            if (phones.length) await phones[0].run();
            assert.deepStrictEqual(f.events, []);
            if (f.frame().rows.some(r => r.label === seen[0])) break;
        }
        const expected = f.state.phones.filter(p => !rememberNext || p.canRemember);
        assert.deepStrictEqual(seen, expected.map(p => p.name));
        if (!expected.length) return;
        const last = expected[expected.length - 1];
        for (let i = 0; i < 16; ++i) {
            const wanted = f.frame().rows.find(r => r.label === last.name);
            if (wanted) { await wanted.run(); break; }
            await f.frame().rows.find(r => r.label.startsWith('更多手机')).run();
        }
        assert.deepStrictEqual(f.events, [last.id]);
    } finally { f.selector.leave(); }
}

(async () => {
    for (const units of [24, 29, 48]) {
        const long = '蓝色📱' + '很长的手机名'.repeat(6) + ' SM-S9480';
        const label = fitLabel(long, units);
        assert(label.startsWith('蓝色📱') && label.includes('…') && label.endsWith('9480'));
        assert(!Buffer.from(label).toString('utf8').includes('\ufffd'));
        const repeated = phoneLabels(Array.from({length: 16}, () => ({name: long})), units);
        assert.strictEqual(new Set(repeated).size, 16);
        const suffix = phoneLabels(['Galaxy', 'Galaxy', 'Galaxy · 1'].map(name => ({name})), units);
        assert.strictEqual(new Set(suffix).size, 3);
        for (const name of repeated)
            assert(Array.from(name).reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 1 : 2), 0) <= units);
    }
    for (let n = 1; n <= 16; ++n) {
        await exercise(n, true, true);
        await exercise(n, true, false);
        await exercise(n, false, false);
    }
    const f = fixtures(16, true, false);
    try {
        await f.selector.openWireless();
        for (let i = 0; i < 5; ++i) await f.frame().rows.find(r => r.label.startsWith('更多手机')).run();
        f.state.phones.splice(1);
        await f.frame().rows.find(r => r.label === '使用说明').run();
        await f.frame().rows.find(r => r.label === '返回连接页').run();
        const phone = f.frame().rows.find(r => r.kind === 'phone');
        assert.equal(phone.label, 'Phone 1');
        f.backend.connect = async () => {
            Object.assign(f.state, {state: 'searching', canConnect: false, phones: []});
            throw Object.assign(Error('gone'), {userMessage: '手机已离开，正在重新搜索。'});
        };
        await phone.run();
        assert(f.frame().message.includes('离开'));
        await f.frame().rows.find(r => r.label === '使用说明').run();
        Object.assign(f.state, {state: 'connected', canDisconnect: true, name: 'Other'});
        await f.frame().rows.find(r => r.label === '返回连接页').run();
        assert.deepStrictEqual(f.events, []);
        assert.equal(f.frame().phase, 'connected');
    } finally { f.selector.leave(); }
    console.log('PASS: 48 phone lists, paging, eligibility, exact last ID, stale selection, shrinking list and failed connection');
})().catch(e => {console.error(e); process.exitCode = 1;});
