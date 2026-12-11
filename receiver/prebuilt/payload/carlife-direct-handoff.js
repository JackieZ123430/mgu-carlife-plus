'use strict';

const {spawn} = require('child_process');
const {createInterface} = require('readline');

// Include the phone's full association window and the subsequent IPv4 exchange.
const negotiationTimeout = 85000;

function start(executable, args, log) {
    const child = spawn(executable, args, {stdio: ['pipe', 'pipe', 'pipe']});
    const output = createInterface({input: child.stdout});
    const diagnostics = createInterface({input: child.stderr});
    diagnostics.on('line', log);
    child.stdin.on('error', () => {}); // The helper can close its pipe before release.
    let ready = false;
    let released = false;

    function release() {
        if (released) return;
        released = true;
        child.stdin.end();
        if (!ready) child.kill('SIGTERM');
    }

    const closed = new Promise(resolve => child.once('close', resolve));
    const peer = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(Error('CARLIFE_P2P_NEGOTIATION_TIMEOUT'));
            release();
        }, negotiationTimeout);
        output.once('line', line => {
            clearTimeout(timer);
            try {
                const value = JSON.parse(line);
                ready = true;
                resolve(value);
            } catch (error) {
                reject(error);
                release();
            }
        });
        child.once('error', error => {
            clearTimeout(timer);
            reject(error);
        });
        closed.then(() => {
            clearTimeout(timer);
            if (!ready) reject(Error('CARLIFE_P2P_HELPER_FAILED'));
        });
    });
    return {peer, release, closed};
}

module.exports = {start};
