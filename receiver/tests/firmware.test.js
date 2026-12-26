'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {compatibleHost, check} = require('../src/carlife-firmware');
const baseline = require('../platform/p18-build-inputs.json');
const profile = {firmware:baseline.firmware, files:baseline.factoryBaselineFromOriginalPackage};
assert(!compatibleHost(Buffer.alloc(64)));
assert(!compatibleHost(Buffer.from('7f454c46020101','hex')));
if (process.argv[2]) {
    const root = process.argv[2];
    const host = fs.readFileSync(path.join(root,'usr/bin/carlife'));
    assert(compatibleHost(host));
    assert.strictEqual(check(root,[profile]),profile.firmware);
    const variant = Object.assign({}, profile.files, {'/usr/bin/carlife':'0'.repeat(64)});
    assert.strictEqual(check(root,[{files:variant}]),'compatible-host');
    variant['/usr/lib/libCarLife.so']='0'.repeat(64);
    assert.throws(()=>check(root,[{files:variant}]),/CL_FW/);
    assert(!compatibleHost(host.slice(0,128)));
    const otherArch = Buffer.from(host);
    otherArch.writeUInt16LE(183,18);
    assert(!compatibleHost(otherArch));
    const missing = Buffer.from(host);
    const name = '_ZN7carlife7CarLife11stopSessionEv';
    assert(missing.includes(name));
    missing.fill(0,missing.indexOf(name),missing.indexOf(name)+name.length);
    assert(!compatibleHost(missing));
    console.log('PASS: local factory sample, ABI path, missing interface, unsupported library, architecture and length');
}
