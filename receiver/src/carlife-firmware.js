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
    const error = Error('CL_FW ' + summary.join(' ') + (onlyExecutable ? ' unsupported executable' : ''));
    error.fingerprints = actual;
    throw error;
}

module.exports = {inspect, check};
if (require.main === module) {
    const root = process.env.CARLIFE_TEST_ROOT || '';
    const exists = file => fs.existsSync(path.join(root, file));
    console.log(JSON.stringify({
        node: process.version, arch: process.arch, sha256: inspect(root),
        python: exists('/var/opt/mgu-python/current/bin/python3'),
        sdkExtractor: exists('/var/opt/mgu-deploy/current/oap_link.js'),
        someip: exists('/usr/lib/someip.node')
    }, null, 2));
}
