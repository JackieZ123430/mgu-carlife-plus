'use strict';

const net = require('net');
const endpoint = '/run/owner-carlife-app/control.sock';

function request(op, id) {
    return new Promise((resolve, reject) => {
        const client = net.createConnection(endpoint);
        let data = '';
        function finish(error, value) {
            client.destroy();
            if (error) reject(error);
            else resolve(value);
        }
        client.setEncoding('utf8');
        client.setTimeout(op === 'display' ? 750 : op === 'status' ? 4500 : 40000,
            () => finish(Error('CarLife request timed out')));
        client.on('error', error => finish(error));
        client.on('end', () => finish(Error('CarLife service ended before responding')));
        client.once('connect', () => client.write(JSON.stringify({op, id}) + '\n'));
        client.on('data', chunk => {
            data += chunk;
            if (data.length > 32768) return finish(Error('Invalid CarLife response'));
            if (data.indexOf('\n') === -1) return;
            try {
                const result = JSON.parse(data.split('\n')[0]);
                if (result.ok) return finish(null, result.value);
                const error = Error('CarLife command failed');
                error.userMessage = result.message;
                finish(error);
            } catch (error) { finish(error); }
        });
    });
}

function createAppBackend() {
    let automatic;
    return {
        async status() {
            const result = await request('status');
            automatic = result.automatic;
            return result;
        },
        automatic: {status: () => automatic, toggle: () => request('automatic')},
        display: () => request('display'),
        wake: () => request('open'),
        connect: (_, id) => request('connect', id),
        disconnect: () => request('disconnect'),
        pairBMW: () => request('pair'),
        bluetoothAudio: () => request('bluetoothAudio'),
        openFactory: () => request('show')
    };
}

module.exports = {createAppBackend};
