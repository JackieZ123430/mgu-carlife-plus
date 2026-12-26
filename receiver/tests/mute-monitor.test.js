'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

async function check(closeEarly, failures) {
    let attempts = 0, closed = 0, poll, retry, warnings = 0;
    const changes = [], states = [2, 1, 1, 2];
    const api = {async buildProxy() {
        attempts++;
        return {
            async init() {},
            async waitUntilAvailable() { if (attempts <= failures) throw Error('not ready'); },
            async callMethod() { return {listMainSinks: [{name:'MainSink', sinkID:1, muteState:states.shift()}]}; },
            shutdown() { closed++; }
        };
    }};
    const context = {module: {}, require: () => api,
        setTimeout(fn, ms) { assert.strictEqual(ms, 3000); retry = fn; return 1; },
        clearTimeout() { retry = null; },
        setInterval(fn) { poll = fn; return 2; },
        clearInterval() { poll = null; }};
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/carlife-mute-monitor'), 'utf8'), context);
    const stop = context.module.exports.monitor(x => changes.push(x), () => warnings++);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(closed, 1);
    if (!closeEarly) {
        while (retry && attempts < 4) {
            const run = retry;
            retry = null;
            await run();
        }
        if (failures < 3) {
            await poll(); await poll(); await poll();
            assert.deepStrictEqual(changes, [true, false]);
        } else assert.strictEqual(warnings, 1);
    }
    stop(); stop();
    assert(!retry && !poll);
    assert.strictEqual(attempts, closeEarly ? 1 : Math.min(3, failures + 1));
    assert.strictEqual(closed, attempts);
}

Promise.all([check(true, 1), check(false, 1), check(false, 3)])
    .then(() => console.log('PASS: delayed mute observer, retries, cancellation and cleanup'))
    .catch(error => { console.error(error); process.exitCode = 1; });
