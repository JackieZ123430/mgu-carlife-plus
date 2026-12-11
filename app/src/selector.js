 'use strict';
const stateText = {searching: '\u641c\u7d22\u8bbe\u5907\u2026', available: '\u9009\u62e9\u624b\u673a',
    connecting: '\u6b63\u5728\u8fde\u63a5', connected: '\u5df2\u8fde\u63a5', unavailable: '\u65e0\u7ebf\u8fde\u63a5\u6682\u4e0d\u53ef\u7528'};
function createSelector(view, backend, refreshMs = 1500) {
    let current;
    function leave() { if (current) clearTimeout(current.timer); current = null; }
    function begin(back) {leave(); return current = {back, frame: 0, refresh: 0, operation: 0, busy: false};}
    function render(session, message, rows, phase, actionError = false) {
        if (current !== session) return;
        const frame = ++session.frame;
        view.render({page: 'wireless', title: 'CarLife', message, phase, actionError,
            rows: rows.map(row => ({label: row.label, kind: row.kind, run() {
                if (current !== session || session.frame !== frame || (session.busy && row.kind !== 'cancel')) return;
                return row.run();
            }}))});
    }
    function cancellation(session) {return {label: '\u53d6\u6d88\u8fde\u63a5', kind: 'cancel', run: () => cancel(session)};}
    async function cancel(session) {
        ++session.operation; ++session.refresh; clearTimeout(session.timer);
        session.openAfterConnect = false; session.busy = true;
        render(session, '\u6b63\u5728\u53d6\u6d88\u8fde\u63a5', [], 'cancelling');
        let message;
        try {await backend.disconnect('wireless');}
        catch (error) {message = error.userMessage || '\u53d6\u6d88\u672a\u5b8c\u6210\uff0c\u8bf7\u91cd\u8bd5';}
        if (current !== session) return;
        session.busy = false; return refresh(session, message);
    }
    async function connect(session, id) {
        clearTimeout(session.timer); ++session.refresh;
        const operation = ++session.operation;
        session.busy = true; session.openAfterConnect = true;
        render(session, stateText.connecting, [cancellation(session)], 'connecting');
        let message;
        try {await backend.connect('wireless', id);}
        catch (error) {message = error.userMessage || '\u8fde\u63a5\u672a\u5b8c\u6210\uff0c\u8bf7\u91cd\u8bd5';}
        if (current !== session || operation !== session.operation) return;
        session.busy = false; return refresh(session, message);
    }
    async function refresh(session, message) {
        const request = ++session.refresh;
        try {
            const {wireless} = await backend.status();
            if (current !== session || request !== session.refresh) return;
            if (wireless.state === 'connected' && session.openAfterConnect) {
                leave(); await view.dismiss(); await backend.openFactory(); return;
            }
            const active = wireless.canDisconnect || ['connecting', 'connected'].includes(wireless.state);
            const rows = active ? [cancellation(session)] : wireless.canConnect ?
                (wireless.phones || []).map(phone => ({label: phone.name, kind: 'device', run: () => connect(session, phone.id)})) : [];
            rows.push({label: '\u8fd4\u56de', kind: 'back', run: session.back});
            render(session, message || wireless.message || stateText[wireless.state], rows, wireless.state, !!message);
        } catch (_) {
            if (current !== session || request !== session.refresh) return;
            render(session, '\u6682\u65f6\u65e0\u6cd5\u8bfb\u53d6\u8fde\u63a5\u72b6\u6001\uff0c\u6b63\u5728\u91cd\u8bd5', [], 'unavailable', true);
        }
        if (current === session && !session.busy) session.timer = setTimeout(() => refresh(session), refreshMs);
    }
    function showWireless(session) {
        render(session, '\u6b63\u5728\u8bfb\u53d6\u8fde\u63a5\u72b6\u6001', [], 'loading');
        return refresh(session);
    }
    function openModes(proceedWired) {
        const session = begin(() => openModes(proceedWired));
        render(session, '', [{label: '\u6709\u7ebf\u8fde\u63a5', run: async () => {
            leave(); await view.dismiss(); await proceedWired();
        }}, {label: '\u65e0\u7ebf\u8fde\u63a5', run: () => showWireless(session)}], 'mode');
    }
    return {open(proceedWired) {
        if (typeof proceedWired !== 'function') throw TypeError('Factory callback required');
        openModes(proceedWired);
    }, openWireless() {
        const session = begin(async () => {leave(); await view.dismiss();});
        return showWireless(session);
    }, leave};
}
module.exports = {createSelector};
