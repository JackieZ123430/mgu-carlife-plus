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

        render('wireless', '正在读取连接状态', [], 'loading');

        return refreshWireless(session);

    }

    function backRow(session) {

        return {label: '返回', kind: 'back', run: session.back};

    }

    function showHelp(session, page = 0) {

        clearTimeout(session.timer);

        ++session.refresh;

        const pages = [

            ['连接方法（1/2）', '手机和车机连接同一个 Wi-Fi。',

                '打开手机 CarLife+ 的连接功能，再在车机选择手机。'],

            ['连接操作（2/2）', '连接中可取消；已连接后点“断开连接”。',

                '若提示下载完整版，按提示从手机应用商店安装后再连接。']

        ];

        const [title, hint, text] = pages[page];

        const rows = [];

        if (page > 0) rows.push({label: '上一页', run: () => showHelp(session, page - 1)});

        if (page + 1 < pages.length) rows.push({label: '下一页', run: () => showHelp(session, page + 1)});

        rows.push({label: '返回连接页', run: () => refreshWireless(session)});

        render('help', text, rows, 'help', false, title + ' · ' + hint);

    }

    async function cancelConnection(session) {
        session.operation = (session.operation || 0) + 1;
        ++session.refresh; clearTimeout(session.timer);
        session.openAfterConnect = false; session.cancelled = true;
        render('wireless', '\u6b63\u5728\u53d6\u6d88\u8fde\u63a5', [], 'cancelling');
        let message;
        try { await backend.disconnect('wireless'); }
        catch (error) { message = error.userMessage || '\u53d6\u6d88\u672a\u5b8c\u6210\uff0c\u8bf7\u91cd\u8bd5'; }
        session.cancelled = false; session.busy = false;
        if (current === session) return refreshWireless(session, message);
    }

    async function runWireless(session, operation, connecting = false) {

        clearTimeout(session.timer);

        const operationGeneration = session.operation = (session.operation || 0) + 1;
        session.busy = true;
        if (connecting) render('wireless', '正在连接', [{label: '取消连接', kind: 'cancel', run: () => cancelConnection(session)}], 'connecting');

        ++session.refresh;

        let message;

        try {

            await operation();

        } catch (error) {

            message = (error && error.userMessage) || '连接操作未完成，请重试';

        } finally {

            if (session.operation === operationGeneration) session.busy = false;

        }

        if (current === session && !session.cancelled && session.operation === operationGeneration) return refreshWireless(session, message);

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

                        run: () => { session.openAfterConnect = true; return runWireless(session, () => backend.connect('wireless', phone.id), true); }});

                }

            }

            if (wireless.canDisconnect) {

                rows.push({label: wireless.state === 'connecting' ? '取消连接' : '断开连接',

                    kind: 'cancel', run: () => cancelConnection(session)});

            }

            rows.push({label: '使用说明', run: () => showHelp(session)});

            if (wireless.state === 'connected') {

                if (backend.bluetoothAudio) rows.unshift({label: '切换到手机蓝牙音频',
                    run: () => runWireless(session, () => backend.bluetoothAudio())});
                rows.unshift({label: '返回 CarLife 画面', run: async () => {

                    await session.back();

                    await backend.openFactory();

                }});

                rows.push({label: '关闭', kind: 'cancel', run: session.back});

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

