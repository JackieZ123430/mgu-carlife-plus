'use strict';

// SPDX-License-Identifier: AGPL-3.0-only
// Root activation hook for mgu-deploy. No shell commands or OEM file replacement.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const root = process.env.CARLIFE_TEST_ROOT || '';
const target = p => path.join(root, p);
const runtime = '/var/opt/owner-carlife-native-menu';
const state = target('/var/opt/jackiez-carlife-receiver/install-state.json');
const dropin = '/etc/systemd/system/carlife.service.d/60-owner-carlife-native.conf';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
let phase = 'package';
function read(p) { try { return fs.readFileSync(p); } catch (e) { if (e.code !== 'ENOENT') throw e; return null; } }
function mkdir(p) {
    if (fs.existsSync(p)) {
        if (!fs.lstatSync(p).isDirectory()) throw Error('Not a directory: ' + p);
        return;
    }
    mkdir(path.dirname(p)); fs.mkdirSync(p, 0o755);
}
function write(p, data, mode) {
    mkdir(path.dirname(p));
    if (fs.existsSync(p) && !fs.lstatSync(p).isFile()) throw Error('Unexpected target: ' + p);
    const temp = p + '.' + crypto.randomBytes(6).toString('hex');
    try {
        fs.writeFileSync(temp, data, {flag: 'wx', mode: mode || 0o644});
        fs.renameSync(temp, p);
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function systemctl(args) { if (!root) cp.execFileSync('/bin/systemctl', args, {stdio: 'pipe'}); }
function rootWrite(action) {
    if (root) return action();
    const row = fs.readFileSync('/proc/mounts', 'utf8').split('\n').find(x => x.split(' ')[1] === '/');
    const ro = row && row.split(' ')[3].split(',').includes('ro');
    if (ro) cp.execFileSync('/bin/mount', ['-o', 'remount,rw', '/']);
    try { return action(); } finally {
        if (ro) cp.execFileSync('/bin/mount', ['-o', 'remount,ro', '/']);
    }
}
function preflight() {
    phase = 'payload';
    const manifest = require('./payload-manifest.json');
    Object.keys(manifest).forEach(name => {
        if (path.basename(name) !== name || sha(fs.readFileSync(path.join(__dirname, 'payload', name))) !== manifest[name])
            throw Error('Receiver payload checksum mismatch: ' + name);
    });
    const inputs = require('./payload/p18-build-inputs.json');
    phase = 'firmware';
    const profile = require('./payload/carlife-firmware').check(root, [
        {firmware: inputs.firmware, files: inputs.factoryBaselineFromOriginalPackage}
    ]);
    if (!root) {
        phase = 'platform';
        if (process.arch !== 'x64' || process.platform !== 'linux') throw Error('Requires x86-64 MGU Linux');
        for (const file of ['/usr/lib/someip.node', '/usr/lib/libschedconfig.so.1', '/usr/bin/node']) {
            if (!fs.existsSync(file)) throw Error('Missing ' + file);
        }
        const user = cp.execFileSync('/bin/systemctl', ['show', 'carlife.service', '-p', 'User'],
            {encoding:'utf8'}).trim().replace(/^User=/, '');
        const account = fs.readFileSync('/etc/passwd', 'utf8').split('\n').find(line => line.split(':')[0] === user);
        if (user !== '13005' && (!account || account.split(':')[2] !== '13005'))
            throw Error('Unsupported CarLife service identity');
    }
    phase = 'python';
    if (!fs.existsSync(target('/var/opt/mgu-python/current/bin/python3')))
        throw Error('mgu-python dependency is not installed');
    phase = 'hmi';
    const platform = require('./payload/carlife-firmware').mainApp(root);
    return {profile, platform};
}
function localSdk(directory) {
    // Reuse the Store's public SDK extractor. SDK bytes stay on their source car.
    // A previously privacy-marked BMW package is accepted only with a pinned
    // bundle fingerprint; arbitrary locally installed apps remain excluded.
    if (root) return {index: Buffer.from('module.exports = {};\n'), package: Buffer.from('{"name":"oap-sdk","version":"0.0.0-test"}')};
    const link = require('/var/opt/mgu-deploy/current/oap_link.js');
    const candidates = link.unitDonors(directory, '/var/opt/public/oap');
    for (const allowed of require('./payload/sdk-donors.json')) {
        const file = directory + '/preinstalled_apps/' + allowed.archive;
        const data = read(file);
        if (!data) continue;
        const member = link.untar(data).find(x => x.name === allowed.member);
        if (member && sha(member.data) === allowed.sha256 && !candidates.includes(file)) candidates.push(file);
    }
    const sdk = link.sdkModule(candidates);
    if (!sdk.api.includes('OnlineApp') || !sdk.api.includes('someipBuilders')) throw Error('Local SDK lacks required API');
    return {index: Buffer.from(sdk.index), package: Buffer.from(JSON.stringify({name:'oap-sdk', version:sdk.sdkVersion || '0.0.0-local', main:'index.js'}))};
}
function undo(record) {
    // Validate all files before changing any of them.
    for (const item of record.files) {
        const current = read(target(item.path));
        if (current && sha(current) !== item.installed && !item.preserve)
            throw Error('File changed after installation: ' + item.path);
    }
    for (const item of record.files.slice().reverse()) {
        const p = target(item.path);
        const current = read(p);
        if (current && sha(current) !== item.installed && item.preserve) continue;
        if (item.before === null) { if (current) fs.unlinkSync(p); }
        else write(p, Buffer.from(item.before, 'base64'), item.mode);
    }
}
function activate() {
    const {profile, platform} = preflight();
    phase = 'sdk';
    const sdk = localSdk(platform.directory);
    phase = 'state';
    const manifest = require('./payload-manifest.json');
    const previous = read(state);
    const record = previous ? JSON.parse(previous) : {schema: 1, files: []};
    if (record.pending) throw Error('Previous installation requires recovery');
    const wanted = Object.keys(manifest).map(name => ({path: runtime + '/' + name,
        bytes: fs.readFileSync(path.join(__dirname, 'payload', name))}));
    wanted.push({path: '/var/opt/jackiez-carlife-receiver/sdk/platform.json', bytes:Buffer.from(JSON.stringify(platform))});
    wanted.push({path: '/var/opt/jackiez-carlife-receiver/sdk/index.js', bytes:sdk.index});
    wanted.push({path: '/var/opt/jackiez-carlife-receiver/sdk/package.json', bytes:sdk.package});
    wanted.push({path: dropin, bytes: Buffer.from('[Service]\n' +
        'ExecStartPre=-!/usr/bin/node ' + runtime + '/native-menu-runtime.js --prepare\n' +
        'ExecStart=\nExecStart=/usr/bin/env LD_PRELOAD=/usr/lib/libschedconfig.so.1:' + runtime + '/factory-bridge.so /usr/bin/carlife\n' +
        'ExecStartPost=-!/usr/bin/node ' + runtime + '/native-menu-runtime.js --background\n')});
    // Preserve user choices and pairing data. Install a default only on a fresh receiver.
    if (!read(target(runtime + '/carlife-p2p.json'))) wanted.push({path: runtime + '/carlife-p2p.json',
        bytes: Buffer.from(JSON.stringify({enabled: true, control: 'wlan0', requireFactoryBridge: true, frequency: 0}) + '\n')});
    const beforeTransaction = wanted.map(item => ({path: item.path, before: read(target(item.path)),
        mode: fs.existsSync(target(item.path)) ? fs.statSync(target(item.path)).mode & 0o777 : 0o644}));
    for (const item of wanted) {
        const old = record.files.find(x => x.path === item.path);
        const current = read(target(item.path));
        if (old && current && sha(current) !== old.installed) throw Error('Managed receiver file was modified: ' + item.path);
    }
    record.pending = true;
    phase = 'write';
    write(state, Buffer.from(JSON.stringify(record)), 0o600);
    try {
        rootWrite(() => wanted.forEach((item, index) => {
            const old = record.files.find(x => x.path === item.path);
            if (!old) record.files.push({path: item.path,
                before: beforeTransaction[index].before === null ? null : beforeTransaction[index].before.toString('base64'),
                mode: beforeTransaction[index].mode, installed: sha(item.bytes), preserve: item.path.endsWith('/carlife-p2p.json')});
            else old.installed = sha(item.bytes);
            write(state, Buffer.from(JSON.stringify(record)), 0o600);
            write(target(item.path), item.bytes);
        }));
        phase = 'service';
        systemctl(['daemon-reload']);
        systemctl(['restart', 'carlife.service']);
        if (!root && (profile === 'compatible-host' || platform.hmi === 'ID8')) {
            phase = 'bridge';
            cp.execFileSync('/usr/bin/node', [runtime + '/native-menu-runtime.js', '--verify'],
                {timeout: 12000, stdio: 'pipe'});
        }
        record.pending = false; write(state, Buffer.from(JSON.stringify(record)), 0o600);
    } catch (error) {
        rootWrite(() => beforeTransaction.slice().reverse().forEach(item => {
            const p = target(item.path);
            if (item.before === null) { if (fs.existsSync(p)) fs.unlinkSync(p); }
            else write(p, item.before, item.mode);
        }));
        if (previous) write(state, previous, 0o600); else if (fs.existsSync(state)) fs.unlinkSync(state);
        systemctl(['daemon-reload']); systemctl(['restart', 'carlife.service']);
        throw error;
    }
    console.log(JSON.stringify({status: 'CarLife receiver installed; waiting for its application', profile, hmi: platform.hmi}));
}
function deactivate() {
    phase = 'restore';
    const saved = read(state);
    if (!saved) { console.log(JSON.stringify({status: 'Receiver already removed'})); return; }
    rootWrite(() => undo(JSON.parse(saved)));
    systemctl(['daemon-reload']); systemctl(['restart', 'carlife.service']);
    fs.unlinkSync(state);
    console.log(JSON.stringify({status: 'Restored the receiver state from before installation'}));
}
try {
    if (!root && process.getuid() !== 0) throw Error('Receiver installer requires root');
    if (process.argv[2] === 'activate') activate();
    else if (process.argv[2] === 'deactivate') deactivate();
    else if (process.argv[2] === 'check') preflight();
    else throw Error('Expected activate, deactivate or check');
} catch (error) {
    // mgu-deploy shows only the last nonempty stderr line to the driver.
    if (error.fingerprints) console.error(JSON.stringify(error.fingerprints));
    const message = String(error.message || error).split(/[\r\n]/)[0].slice(0, 128);
    console.error(error.fingerprints ? message : 'CL_' + phase.toUpperCase() + ' ' + message);
    process.exitCode = 1;
}
