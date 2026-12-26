'use strict';

// Can also be run on its own. Read only the three receiver inputs, never
// account data, phone identifiers, pairing records or the contents of logs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const files = ['/usr/bin/carlife', '/usr/lib/libCarLife.so', '/usr/lib/libCarLifeMedia.so'];

function inspect(root) {
    const result = {};
    for (const file of files) {
        try {
            const data = fs.readFileSync(path.join(root, file));
            result[file] = crypto.createHash('sha256').update(data).digest('hex');
        } catch (error) {
            result[file] = error.code === 'ENOENT' ? 'missing' : 'unreadable';
        }
    }
    return result;
}

// This contract only covers the main executable. Both C++ libraries must
// still match one profile in full because the bridge uses their data layouts.
const required = {
    "_ZN7carlife7CarLife12startSessionENS_10DeviceTypeENSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEEE": "import",
    "_ZN7carlife7CarLifeC1EPNS_15CarLifeListenerE": "import",
    "_ZN7carlife7CarLife14sendTouchEventERKNS_10TouchEventE": "import",
    "_ZN7QObject11connectImplEPKS_PPvS1_S3_PN9QtPrivate15QSlotObjectBaseEN2Qt14ConnectionTypeEPKiPK11QMetaObject": "import",
    "_ZN7carlife7CarLife11stopSessionEv": "import",
    "_ZN7QString15fromUtf8_helperEPKci": "import",
    "_ZN7carlife15corelib_handler14CorelibHandler16staticMetaObjectE": "object48",
    "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onSessionStatusChangedERKNS_13SessionStatusERKNS_16SessionErrorCodeE": "export",
    "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onRemoteScreenInactiveENS_25eRemoteScreenInactiveTypeE": "export",
    "_ZThn24_N7carlife15corelib_handler12CorelibProxy20onRemoteScreenActiveEv": "export"
};

function compatibleHost(data) {
    // ELF64 little-endian x86-64 PIE. No code from the candidate is executed.
    if (!data || data.length < 64 || data.slice(0, 7).toString('hex') !== '7f454c46020101' ||
        data.readUInt16LE(16) !== 3 || data.readUInt16LE(18) !== 62 || data.readUInt16LE(58) !== 64) return false;
    function offset(i) { return data.readUInt32LE(i + 4) ? Infinity : data.readUInt32LE(i); }
    const start = offset(40), count = data.readUInt16LE(60);
    if (!count || start + count * 64 > data.length) return false;
    const names = new Set(Object.keys(required));
    let needed = false;
    for (let n = 0; n < count; n++) {
        const section = start + n * 64, type = data.readUInt32LE(section + 4);
        if (type !== 11 && type !== 6) continue; // DYNSYM, DYNAMIC
        const stride = type === 11 ? 24 : 16;
        const base = offset(section + 24), size = offset(section + 32), link = data.readUInt32LE(section + 40);
        if (offset(section + 56) !== stride || link >= count || base + size > data.length ||
            size % stride || size / stride > 100000) return false;
        const strings = start + link * 64, table = offset(strings + 24), length = offset(strings + 32);
        if (data.readUInt32LE(strings + 4) !== 3 || table + length > data.length) return false;
        for (let i = base; i < base + size; i += stride) {
            if (type === 6 && offset(i) !== 1) continue; // DT_NEEDED
            const pos = table + (type === 6 ? offset(i + 8) : data.readUInt32LE(i));
            if (pos >= table + length) return false;
            const end = data.indexOf(0, pos);
            if (end < 0 || end >= table + length) return false;
            const name = data.toString('utf8', pos, end);
            if (type === 6) {
                if (name === 'libCarLife.so') needed = true;
                continue;
            }
            if (!names.has(name)) continue;
            const imported = data.readUInt16LE(i + 6) === 0;
            const object = required[name] === 'object48';
            if (imported !== (required[name] === 'import') || data[i + 4] !== (object ? 17 : 18) ||
                (data[i + 5] & 3) !== 0 || (object && offset(i + 16) !== 48)) return false;
            names.delete(name);
        }
    }
    return needed && names.size === 0;
}

function mainApp(root) {
    const roots = {ID7: '/usr/lib/oap-mainapp', ID8: '/usr/lib/oap-mainapp21'};
    const available = Object.keys(roots).filter(id => fs.existsSync(path.join(root, roots[id])));
    let hmi = available[0];
    if (available.length !== 1) {
        const found = new Set();
        const proc = path.join(root || '/', 'proc');
        for (const pid of fs.existsSync(proc) ? fs.readdirSync(proc) : []) {
            if (!/^[0-9]+$/.test(pid)) continue;
            try {
                const name = fs.readFileSync(path.join(proc, pid, 'comm'), 'utf8').trim();
                if (name === 'Hmi8' || name === 'HmiMain3D') found.add(name === 'Hmi8' ? 'ID8' : 'ID7');
            } catch (_) {} // Short-lived process.
        }
        if (found.size !== 1) throw Error('Cannot identify ID7/ID8 MainApp');
        hmi = Array.from(found)[0];
    }
    return {hmi, directory: roots[hmi]};
}

function check(root, profiles) {
    const actual = inspect(root);
    // Only accept an entire known combination. Never mix components across builds.
    const match = profiles.find(profile => files.every(file =>
        /^[a-f0-9]{64}$/.test(actual[file]) && actual[file] === profile.files[file]));
    if (match) return match.firmware;
    const summary = files.map(file => path.basename(file) + '=' + actual[file].slice(0, 12));
    // Identify an executable-only mismatch without accepting truncated hashes.
    const onlyExecutable = /^[a-f0-9]{64}$/.test(actual[files[0]]) && profiles.some(profile =>
        files.slice(1).every(file => actual[file] === profile.files[file]));
    if (onlyExecutable && compatibleHost(fs.readFileSync(path.join(root, files[0])))) return 'compatible-host';
    const error = Error('CL_FW ' + summary.join(' ') + (onlyExecutable ? ' unsupported executable' : ''));
    error.fingerprints = actual;
    throw error;
}

module.exports = {inspect, check, compatibleHost, mainApp};
if (require.main === module) {
    const root = process.env.CARLIFE_TEST_ROOT || '';
    const exists = file => fs.existsSync(path.join(root, file));
    console.log(JSON.stringify({
        hmi: (() => { try { return mainApp(root).hmi; } catch (_) { return null; } })(),
        hostAbi: (() => { try { return compatibleHost(fs.readFileSync(path.join(root, files[0]))); } catch (_) { return false; } })(),
        node: process.version, arch: process.arch, sha256: inspect(root),
        python: exists('/var/opt/mgu-python/current/bin/python3'),
        sdkExtractor: exists('/var/opt/mgu-deploy/current/oap_link.js'),
        someip: exists('/usr/lib/someip.node')
    }, null, 2));
}
