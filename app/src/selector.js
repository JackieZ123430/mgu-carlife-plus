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

    function render(page, message, rows, phase, actionError = false, hint = '') {
        const session = current;
        const frame = ++session.frame;
        view.render({
            page,
            title: page === 'help' ? '使用说明' : page === 'wireless' ? '无线连接' : 'CarLife',
            hint,
            message,
            phase, actionError,
            rows: rows.map(row => ({
                label: row.label,
                kind: row.kind,
                run: () => {
                    if (current !== session || session.frame !== frame || session.cancelled || (session.busy && row.kind !== 'cancel')) return;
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
        render('wireless', '正在读取连接状态', [cancelRow(session)], 'loading');
        return refreshWireless(session);
    }

    function backRow(session) {
        return {label: '返回', kind: 'back', run: session.back};
    }

    function showHelp(session, page = 0) {
        clearTimeout(session.timer);
        ++session.refresh;
        const pages = [
            ['手机端入口（1/4）', '三星：设置 → 已连接的设备 → 三星车联 → CarLife',
                '独立版：打开 CarLife+，进入连接车机；首次使用完成授权。'],
            ['完整应用（2/4）', '若提示下载完整版本，请按提示从官方应用商店安装或更新。',
                '仅有设置入口或占位应用，不代表手机已启动无线连接。'],
            ['无线网络（3/4）', '当前局域网连接：手机和车机需连接同一个 Wi-Fi。',
                '手机保持 CarLife 连接功能运行，再在车机选择手机；仅配对蓝牙不够。'],
            ['取消与断开（4/4）', '搜索或连接时点“取消”；已连接后点“断开连接”。',
                '刷机或重装后重新完成授权与配对。正常使用不需要 ADB 或 USB 调试。']
        ];
        const [title, hint, text] = pages[page];
        const rows = [];
        if (page > 0) rows.push({label: '上一页', run: () => showHelp(session, page - 1)});
        if (page + 1 < pages.length) rows.push({label: '下一页', run: () => showHelp(session, page + 1)});
        rows.push({label: '返回连接页', run: () => refreshWireless(session)});
        render('help', text, rows, 'help', false, title + ' · ' + hint);
    }

    function cancelRow(session) {
        return {label: '取消', kind: 'cancel', run: async () => {
            session.cancelled = true;
            clearTimeout(session.timer);
            ++session.refresh;
            render('wireless', '正在取消连接', [], 'cancelling');
            try {
                await backend.disconnect('wireless');
                if (current === session) await session.back();
            } catch (error) {
                session.cancelled = false;
                if (current === session) return refreshWireless(session,
                    error.userMessage || '取消未完成，请重试');
            }
        }};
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
        if (current === session && !session.cancelled) return refreshWireless(session, message);
    }

    async function refreshWireless(session, message) {
        const refresh = ++session.refresh;
        try {
            const {wireless} = await backend.status();
            if (current !== session || session.refresh !== refresh) return;
            if (wireless.state === 'connected' && session.openAfterConnect) {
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
                        run: () => { session.openAfterConnect = true; return runWireless(session, () => backend.connect('wireless', phone.id)); }});
                }
            }
            if (wireless.canDisconnect) {
                rows.push({label: wireless.state === 'connecting' ? '取消连接' : '断开连接',
                    run: () => runWireless(session, () => backend.disconnect('wireless'))});
            }
            rows.push({label: '使用说明', run: () => showHelp(session)});
            if (wireless.state === 'connected') {
                rows.unshift({label: '返回 CarLife 画面', run: async () => {
                    await session.back();
                    await backend.openFactory();
                }});
                rows.push({label: '关闭', kind: 'cancel', run: session.back});
            } else rows.push(cancelRow(session));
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
            render('wireless', '暂时无法读取无线连接状态，正在重试', [cancelRow(session), backRow(session)], 'unavailable');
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
