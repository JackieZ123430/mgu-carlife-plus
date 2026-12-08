'use strict';

const stateText = {
    searching: '正在查找手机',
    available: '选择要连接的手机',
    connecting: '正在连接',
    connected: '已连接',
    unavailable: '无线连接暂不可用'
};

// The view belongs to the factory CarLife entry. It renders the supplied page
// and dispatches that render's actions. Its exit event must call leave().
function createSelector(view, backend, refreshMs = 1500) {
    let current;

    function leave() {
        if (current) clearTimeout(current.timer);
        current = null;
    }

    function render(page, message, rows, phase, actionError = false) {
        const session = current;
        const frame = ++session.frame;
        view.render({
            page,
            title: page === 'wireless' ? '无线连接' : 'CarLife',
            message,
            phase, actionError,
            rows: rows.map(row => ({
                label: row.label,
                kind: row.kind,
                run: () => {
                    if (current !== session || session.frame !== frame || session.busy) return;
                    return row.run();
                }
            }))
        });
    }

    function startSession(back) {
        leave();
        current = {back, frame: 0, refresh: 0, busy: false};
        return current;
    }

    function showModes(proceedWired, message = '') {
        const session = startSession(() => showModes(proceedWired));
        render('mode', message, [
            {label: '有线连接', run: async () => {
                leave();
                try {
                    await view.dismiss();
                    await proceedWired();
                } catch (_) {
                    if (!current) showModes(proceedWired, '暂时无法打开有线 CarLife，请重试');
                }
            }},
            {label: '无线连接', run: () => showWireless(session)}
        ]);
    }

    function showWireless(session) {
        render('wireless', '正在查找手机', [backRow(session)], 'searching');
        return refreshWireless(session);
    }

    function backRow(session) {
        return {label: '返回', kind: 'back', run: session.back};
    }

    async function runWireless(session, operation) {
        clearTimeout(session.timer);
        session.busy = true;
        ++session.refresh;
        let message;
        try {
            await operation();
        } catch (error) {
            message = (error && error.userMessage) || '连接操作未完成，请重试';
        } finally {
            session.busy = false;
        }
        if (current === session) return refreshWireless(session, message);
    }

    async function refreshWireless(session, message) {
        const refresh = ++session.refresh;
        try {
            const {wireless} = await backend.status();
            if (current !== session || session.refresh !== refresh) return;
            if (wireless.state === 'connected') {
                leave();
                await view.dismiss();
                await backend.openFactory();
                return;
            }
            const rows = [];
            const automatic = backend.automatic && backend.automatic.status();
            if (automatic && (automatic.direct || automatic.enabled || automatic.rememberNext ||
                (wireless.phones || []).some(phone => phone.canRemember))) {
                const label = automatic.enabled ? '关闭上车自动连接' :
                    automatic.rememberNext ? '取消记住所选手机' : '开启上车自动连接';
                rows.push({label, run: () => runWireless(session, () => backend.automatic.toggle())});
            }
            if (wireless.canConnect) {
                for (const phone of wireless.phones || []) {
                    if (automatic && automatic.rememberNext && !phone.canRemember) continue;
                    rows.push({label: phone.name,
                        run: () => runWireless(session, () => backend.connect('wireless', phone.id))});
                }
            }
            if (wireless.canDisconnect) {
                rows.push({label: '断开连接',
                    run: () => runWireless(session, () => backend.disconnect('wireless'))});
            }
            if (backend.pairBMW && automatic && (automatic.direct || automatic.enabled)) {
                rows.push({label: '配对 BMW 蓝牙', run: () => runWireless(session, () => backend.pairBMW())});
            }
            rows.push(backRow(session));
            const remembering = automatic && automatic.rememberNext && wireless.canConnect;
            const detail = message || (remembering ?
                '选择手机，出画后将记住这台手机并检查 BMW 蓝牙配对' : wireless.message);
            const status = [stateText[wireless.state], wireless.name && !wireless.canConnect
                ? wireless.name : '', detail].filter(Boolean);
            render('wireless', Array.from(new Set(status)).join(' · '), rows, wireless.state,
                Boolean(message || remembering || (wireless.canConnect && wireless.message !== stateText.available)));
        } catch (_) {
            if (current !== session || session.refresh !== refresh) return;
            render('wireless', '暂时无法读取无线连接状态，正在重试', [backRow(session)], 'unavailable');
        }
        if (current === session && !session.busy) {
            session.timer = setTimeout(() => refreshWireless(session), refreshMs);
        }
    }

    return {
        open(proceedWired) {
            if (typeof proceedWired !== 'function') throw new TypeError('Factory CarLife callback required');
            showModes(proceedWired);
        },

        // The separate wireless row opens this page directly and returns to the native menu.
        openWireless() {
            const session = startSession(async () => {
                leave();
                await view.dismiss();
            });
            return showWireless(session);
        },

        leave
    };
}

module.exports = {createSelector};
