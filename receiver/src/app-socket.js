'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');

const appId = 'jackiez_carlife_review';
const appRoot = '/var/opt/public/oap';
const directory = '/run/owner-carlife-app';
const endpoint = path.join(directory, 'control.sock');

function installedUid() {
    const registry = path.join(appRoot, 'oap_12201/data/apps', appId + '.json');
    const app = JSON.parse(fs.readFileSync(registry, 'utf8'));
    const uid = Number(app.userId);
    if (!Number.isInteger(uid) || uid <= 12201 || uid > 12450) throw Error('Invalid CarLife application UID');
    const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'oap_' + uid, 'source/package.json'), 'utf8'));
    if (pkg.name !== appId) throw Error('Installed CarLife application identity mismatch');
    return uid;
}

async function startAppSocket(backend, wakeWifi, log) {
    const uid = installedUid();
    try { fs.mkdirSync(directory, 0o700); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || info.uid !== 0) throw Error('Unexpected CarLife app directory');
    fs.chownSync(directory, 0, uid);
    fs.chmodSync(directory, 0o710);
    try {
        const previous = fs.lstatSync(endpoint);
        if (!previous.isSocket() || previous.uid !== 0) throw Error('Unexpected CarLife app socket');
        fs.unlinkSync(endpoint);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }

    const display = require('./carlife-display').displayReader();
    async function execute(request) {
        switch (request.op) {
            case 'display': return display();
            case 'status':
                return {wireless: (await backend.status()).wireless, automatic: backend.automatic.status()};
            case 'open':
                return wakeWifi();
            case 'connect': {
                if (typeof request.id !== 'string' || !request.id || request.id.length > 160) {
                    throw Error('Invalid CarLife phone identifier');
                }
                const {wireless} = await backend.status();
                if (!wireless.canConnect || !(wireless.phones || []).some(phone => phone.id === request.id)) {
                    const error = Error('CARLIFE_DEVICE_GONE');
                    error.userMessage = '手机已离开，正在重新搜索。';
                    throw error;
                }
                return backend.connect('wireless', request.id);
            }
            case 'disconnect': return backend.disconnect('wireless');
            case 'automatic': return backend.automatic.toggle();
            case 'pair': return backend.pairBMW();
            case 'bluetoothAudio': return backend.bluetoothAudio();
            case 'show': return backend.openFactory();
            default: throw Error('Unknown CarLife application command');
        }
    }

    const clients = new Set();
    const server = net.createServer(client => {
        clients.add(client);
        client.setEncoding('utf8');
        client.setTimeout(45000, () => client.destroy());
        client.on('error', () => client.destroy());
        client.on('close', () => clients.delete(client));
        let input = '';
        let submitted = false;
        client.on('data', fragment => {
            if (submitted) return;
            input += fragment;
            if (input.length > 1024) return client.destroy();
            if (input.indexOf('\n') === -1) return;
            submitted = true;
            Promise.resolve().then(() => execute(JSON.parse(input.split('\n')[0]))).then(
                value => client.end(JSON.stringify({ok: true, value}) + '\n'),
                error => {
                    log(error);
                    client.end(JSON.stringify({ok: false, message: error.userMessage}) + '\n');
                });
        });
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(endpoint, () => {
            try {
                fs.chownSync(endpoint, 0, uid);
                fs.chmodSync(endpoint, 0o660);
                resolve();
            } catch (error) {
                server.close();
                reject(error);
            }
        });
    });
    server.on('error', log);
    return () => {
        clients.forEach(client => client.destroy());
        return new Promise(resolve => server.close(resolve));
    };
}

module.exports = {startAppSocket};
