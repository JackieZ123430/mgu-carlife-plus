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

function monitor(onChange, log) {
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
            if (!closed) update(answer);
        } catch (_) {
            if (!closed) update(null);
        } finally { pending = false; }
    }
    (async () => {
        const api = require('/usr/lib/someip.node');
        proxy = await api.buildProxy(require('./carlife-audio-command.json'), '1');
        await proxy.init();
        if (closed) return;
        await proxy.waitUntilAvailable(2200);
        if (closed) return;
        timer = setInterval(poll, 350);
        await poll();
    })().catch(() => { if (!closed) log('Factory CarLife mute observer unavailable'); })
        .then(() => { if (closed && proxy && proxy.shutdown) return proxy.shutdown(); })
        .catch(() => {});
    return () => {
        closed = true;
        clearInterval(timer);
        if (proxy && proxy.shutdown) Promise.resolve().then(() => proxy.shutdown()).catch(() => {});
    };
}

module.exports = {mainMute, createTransition, monitor};
