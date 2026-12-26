'use strict';
// Exercise the actual app bootstrap with the synchronous and asynchronous SDK
// contracts seen on the bench. No OEM code or hardware is needed for this test.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');
const source = fs.readFileSync(path.join(__dirname, '../../app/src/app.js'), 'utf8');
async function exercise(asynchronous) {
    let opened = false, initialized = false, mapped = false, nativePaths = false;
    const errors = [];
    const uuid = 'carlife-test-entry';
    const state = Object.assign(new EventEmitter(), {updateResources: async () => {}});
    const rhmi = {
        getByName(name) { assert.equal(name, 'CarLifeWireless'); return state; },
        async mapEntryState(id, value) { assert.equal(id, uuid); assert.equal(value, state); mapped = true; },
        async flush() {}, async openEntryState(id) { assert.equal(id, uuid); }
    };
    const entry = {getDescription: () => ({uuid}), init: async () => {}};
    let resolve, reject;
    const done = new Promise((a,b) => {resolve=a;reject=b;});
    class OnlineApp extends EventEmitter {
        constructor() { super(); if (!asynchronous) this.rhmiApplication = rhmi; }
        async start() {}
        async getRhmiApplication() { return rhmi; }
        getEntryPoints() { return asynchronous ? Promise.resolve([entry]) : [entry]; }
        getLastExecutedEntryPointUuid() { return uuid; }
        async registerActive() {}
        async initialized() { assert(mapped); initialized = true; }
        async registerHmiVisible() {}
        async unregisterHmiVisible() {}
    }
    const sandbox = {
        process: {env: {}, getuid: () => 12246, exit() {}},
        console: {error(value) { errors.push(value); reject(Error(value)); }},
        require(name) {
            if (name.endsWith('/sdk/platform.json')) return {hmi: asynchronous ? 'ID8' : 'ID7'};
            if (name === 'module') return {Module: {_initPaths() {nativePaths=true;}}};
            if (name === '/var/opt/jackiez-carlife-receiver/sdk') { assert(nativePaths); return {OnlineApp}; }
            if (name === './wireless-panel') return {async attachWirelessPanel() {
                return {async open() { assert(initialized); opened=true;resolve(); },leave() {}};
            }};
            if (name === './app-backend') return {createAppBackend: () => ({async wake() {}})};
            if (name === 'fs') return {appendFileSync() {}};
            throw Error('Unexpected require: ' + name);
        }
    };
    vm.runInNewContext(source, sandbox, {filename:'app.js'});
    const timeout=setTimeout(() => reject(Error('App did not open')),1000);
    try { await done; } finally { clearTimeout(timeout); }
    assert(sandbox.process.env.NODE_PATH.includes(asynchronous ? '/oap-mainapp21/' : '/oap-mainapp/'));
    assert(opened && mapped && initialized && !errors.length);
}
(async () => {
    await exercise(false); await exercise(true);
    console.log('PASS: app bootstrap opens after synchronous and asynchronous SDK initialization, with native module paths set first');
})().catch(error => {console.error(error);process.exitCode=1;});
