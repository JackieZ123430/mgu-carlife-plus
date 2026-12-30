'use strict';

const {execFile} = require('child_process');

// HDMI EDID lists supported modes, including the cluster. Use the live IVI
// scene and select the center display by its HMI layers, not its screen ID.
function centerMode(text) {
    const screens = [];
    let current;
    for (const line of text.split('\n')) {
        if (/^screen \d+\s*$/.test(line)) {
            current = {};
            screens.push(current);
        } else if (/^\S/.test(line)) current = null;
        if (!current) continue;
        const mode = /^\s+mode:\s+(\d+)x(\d+)(?:@|\s|$)/.exec(line);
        if (mode) Object.assign(current, {width: Number(mode[1]), height: Number(mode[2])});
        if (/^\s+layers:/.test(line)) current.layers = line.trim().split(/\s+/).slice(1);
    }
    const candidates = screens.filter(s => s.width >= 800 && s.width <= 8192 &&
        s.height >= 360 && s.height <= 4096 && s.layers && s.layers.length);
    const matches = candidates.filter(s => s.layers.includes('100') && s.layers.includes('200'));
    const center = matches.length === 1 ? matches[0] : candidates.length === 1 ? candidates[0] : null;
    return center ? {width: center.width, height: center.height} : null;
}

function displayReader(run = execFile, now = Date.now) {
    let last, deadline = 0, pending;
    return function read() {
        if (pending) return pending;
        if (now() < deadline) return Promise.resolve(last);
        pending = new Promise(resolve => {
            run('/usr/bin/ivi-control', ['scene'], {
                env: {XDG_RUNTIME_DIR: '/run/wayland', WAYLAND_DISPLAY: 'wayland-0'},
                timeout: 500, maxBuffer: 256 * 1024, encoding: 'utf8'
            }, (error, output) => resolve(error ? null : centerMode(output)));
        }).catch(() => null).then(mode => {
            pending = null;
            last = mode;
            deadline = now() + (mode ? 15000 : 3000);
            return mode;
        });
        return pending;
    };
}

module.exports = {centerMode, displayReader};
