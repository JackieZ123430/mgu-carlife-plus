'use strict';

function mainMute(answer) {
    const sinks = answer && answer.listMainSinks;
    const main = Array.isArray(sinks) && sinks.find(sink => sink.name === 'MainSink' && sink.sinkID === 1);
    if (!main) return null;
    if (main.muteState === 'MS_MUTED' || main.muteState === 1) return true;
    if (main.muteState === 'MS_UNMUTED' || main.muteState === 2) return false;
    return null;
}

function createTransition(onChange) {
    let baseline = null;
    return answer => {
        const value = mainMute(answer);
        if (value === null) return;
        const changed = baseline !== null && baseline !== value;
        baseline = value;
        if (changed) onChange(value);
    };
}

function monitor(onChange, log, sample = () => {}) {
    const update = createTransition(onChange);
    let proxy;
    let closed = false;
    let pending = false;
    let timer;
    async function poll() {
        if (closed || pending) return;
        pending = true;
        try {
            const answer = await proxy.callMethod('getListMainSinks', {}, 1200);
            if (!closed) { sample(mainMute(answer)); update(answer); }
        } catch (_) {
            if (!closed) { sample(null); update(null); }
        } finally { pending = false; }
    }
    let attempt = 0;
    let retry;
    async function release() {
        const current = proxy;
        proxy = undefined;
        try { if (current && current.shutdown) await current.shutdown(); } catch (_) {}
    }
    async function start() {
        if (closed) return;
        ++attempt;
        try {
            const api = require('/usr/lib/someip.node');
            proxy = await api.buildProxy(require('./carlife-audio-command.json'), '1');
            if (closed) return release();
            await proxy.init();
            if (closed) return release();
            await proxy.waitUntilAvailable(2200);
            if (closed) return release();
        } catch (_) {
            await release();
            if (closed) return;
            if (attempt < 3) retry = setTimeout(start, 3000);
            else log('Factory CarLife mute observer unavailable');
            return;
        }
        timer = setInterval(poll, 350);
        await poll();
    }
    start();
    return () => {
        closed = true;
        clearTimeout(retry);
        clearInterval(timer);
        release();
    };
}

module.exports = {mainMute, createTransition, monitor};
