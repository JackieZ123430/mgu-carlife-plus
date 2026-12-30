'use strict';

// This file is private to the receiver. It only supplies display labels, never
// connection permissions. Keep the original P18 v1 format across upgrades.
const fs = require('fs');
const crypto = require('crypto');
const {validIdentity} = require('./carlife-auto-reconnect');
const limit = 16;
const key = device => device.interface + '/' + device.mac;

function cleanName(value) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffd]/g, ' ')
        .replace(/\s+/g, ' ').trim();
    return Array.from(text).slice(0, 48).join('').trim();
}

function create(file, log = () => {}) {
    const names = new Map();
    let writable = true;
    function load() {
        const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
            (fs.constants.O_NONBLOCK || 0));
        try {
            const st = fs.fstatSync(fd);
            if (!st.isFile() || st.size > 8192 || (process.getuid &&
                (st.uid !== process.getuid() || (st.mode & 0o077)))) throw Error('unsafe cache');
            const data = JSON.parse(fs.readFileSync(fd, 'utf8'));
            if (!data || data.version !== 1 || !Array.isArray(data.phones)) throw Error('unknown format');
            for (const phone of data.phones.slice(-limit)) {
                if (!validIdentity(phone)) continue;
                const name = cleanName(phone.name);
                if (name) names.set(key(phone), {interface: phone.interface, mac: phone.mac, name});
            }
        } finally {
            fs.closeSync(fd);
        }
    }
    try { load(); }
    catch (error) {
        if (error.code !== 'ENOENT') {
            writable = false;
            log('Phone name cache unavailable, using session labels');
        }
    }
    function recall(device) {
        const item = validIdentity(device) && names.get(key(device));
        return item ? item.name : '';
    }
    function save(device, value) {
        const name = cleanName(value);
        if (!name || !validIdentity(device) || name === recall(device)) return;
        names.delete(key(device));
        names.set(key(device), {interface: device.interface, mac: device.mac, name});
        if (names.size > limit) names.delete(names.keys().next().value);
        if (!writable) return;
        let path, created = false;
        try {
            path = file + '.' + crypto.randomBytes(8).toString('hex') + '.new';
            const fd = fs.openSync(path, 'wx', 0o600);
            created = true;
            try {
                fs.writeFileSync(fd, JSON.stringify({version: 1, phones: Array.from(names.values())}) + '\n');
            } finally { fs.closeSync(fd); }
            fs.renameSync(path, file);
            created = false;
        } catch (_) {
            log('Phone name cache write failed, retaining session labels');
        } finally {
            if (created) { try { fs.unlinkSync(path); } catch (_) {} }
        }
    }
    return {recall, save, cleanName};
}

module.exports = {create, cleanName};
