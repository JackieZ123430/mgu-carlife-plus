'use strict';

// Six native action controls are shared by both generations of the HMI.
const actionLimit = 6;

// Keep model suffixes visible (e.g. two phones of the same brand). Split by
// code point so shortening never leaves half a surrogate pair in an RHMI row.
function charUnits(ch) {
    return ch.charCodeAt(0) < 128 ? 1 : 2;
}

function textUnits(value) {
    return Array.from(value).reduce((n, c) => n + charUnits(c), 0);
}

function fitLabel(value, units) {
    const chars = Array.from(value || '');
    if (textUnits(value) <= units) return value;
    let tail = '', head = '', left = units - 2;
    while (chars.length && left - charUnits(chars[chars.length - 1]) >= units * 0.6) {
        const ch = chars.pop();
        tail = ch + tail;
        left -= charUnits(ch);
    }
    for (const ch of chars) {
        if (charUnits(ch) > left) break;
        head += ch;
        left -= charUnits(ch);
    }
    return head.trim() + '…' + tail.trim();
}

function phoneLabels(phones, units) {
    const names = phones.map(phone => phone.name || 'CarLife 手机');
    const labels = names.map(name => fitLabel(name, units));
    // Numbers refer to the complete list. Reserve room for both digits of
    // 10..16. A real name can already end in a suffix we just generated.
    const numbered = names.map((name, i) => {
        const suffix = ' · ' + (i + 1);
        return fitLabel(name, units - textUnits(suffix)) + suffix;
    });
    const result = labels.map((label, i) => labels.indexOf(label) !== labels.lastIndexOf(label) ?
        numbered[i] : label);
    return new Set(result).size === result.length ? result : numbered;
}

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
    const nameUnits = () => view.narrow ? (view.width >= 1800 ? 29 : 24) : 48;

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

        const pages = view.narrow ? [
            ['1/3', '手机连车机热点或共用 Wi-Fi', '手机打开 CarLife+，车机选择手机'],
            ['2/3', '连接中点「取消连接」', '投屏后可返回画面或断开连接'],
            ['3/3', '手机提示安装完整版时', '到手机应用商店更新 CarLife+']
        ] : [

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

            if (connecting && session.operation === operationGeneration) session.openAfterConnect = false;
            message = (error && error.userMessage) || '连接操作未完成，请重试';

        } finally {

            if (session.operation === operationGeneration) session.busy = false;

        }

        if (current === session && !session.cancelled && session.operation === operationGeneration) return refreshWireless(session, message);

    }

    function phoneRows(rows, session, wireless, automatic) {
        if (!wireless.canConnect) {
            session.phonePage = 0;
            return;
        }
        const phones = (wireless.phones || []).filter(phone =>
            !automatic || !automatic.rememberNext || phone.canRemember);
        // Keep Help and the disconnect control reachable on every page.
        const slots = actionLimit - rows.length - 1 - (wireless.canDisconnect ? 1 : 0);
        const perPage = phones.length > slots ? slots - 1 : slots;
        const pages = Math.max(1, Math.ceil(phones.length / perPage));
        const page = session.phonePage = Math.min(session.phonePage || 0, pages - 1);
        const labels = phoneLabels(phones, nameUnits());
        for (let i = page * perPage; i < Math.min((page + 1) * perPage, phones.length); ++i) {
            const phone = phones[i];
            rows.push({label: labels[i], kind: 'phone', run: () => {
                session.openAfterConnect = true;
                return runWireless(session, () => backend.connect('wireless', phone.id), true);
            }});
        }
        if (pages > 1) rows.push({label: '更多手机（' + (page + 1) + '/' + pages + '）', run: () => {
            clearTimeout(session.timer);
            session.phonePage = (page + 1) % pages;
            return refreshWireless(session);
        }});
    }

    async function refreshWireless(session, message) {

        const refresh = ++session.refresh;

        try {

            const {wireless} = await backend.status();

            if (current !== session || session.refresh !== refresh) return;

            if (wireless.state !== 'connecting' && wireless.state !== 'connected') session.openAfterConnect = false;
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

            phoneRows(rows, session, wireless, automatic);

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

            const searching = wireless.state === 'searching';
            const headline = searching ? '正在搜索设备…' : fitLabel(
                [stateText[wireless.state], !wireless.canConnect && wireless.name].filter(Boolean).join(' · '), nameUnits());
            const defaultSearch = searching && detail === '请在同一 Wi-Fi 下打开手机上的 CarLife+';
            const specific = detail && !defaultSearch && detail !== stateText[wireless.state];
            render('wireless', specific ? detail : headline, rows, wireless.state,
                Boolean(message || remembering || specific), specific ? headline : '');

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

module.exports = {createSelector, fitLabel, phoneLabels};

