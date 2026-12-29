'use strict';

const deviceInterface = 'de.bmw.infotainment.devicemanager.devicepresentation.DevicePresentation';
const managerInterface = 'de.bmw.infotainment.a4a.baiducarlife.carlifehmi.BaiduCarLifeManager';
// DevicePresentation can expose enum names or the numeric values in native-menu-config.json.
const deviceEnum = {USB:4, CARLIFE:50, CARPLAY:2, ANDROID_AUTO:3, MIRACAST:40};
const includes = (value, item) => Array.isArray(value) &&
    (value.includes(item) || (deviceEnum[item] !== undefined && value.includes(deviceEnum[item])));
const otherProjections = ['CARPLAY', 'ANDROID_AUTO', 'MIRACAST'];

function wiredRole(row) {
    if (!row || row.present === false) return 'none';
    const connected = includes(row.connectedTechnologies, 'USB');
    if (!connected && !(row.present && includes(row.visibleTechnologies, 'USB'))) return 'none';
    if (connected && includes(row.active, 'CARLIFE')) return 'active';
    return [row.active, row.configured, row.capabilities].some(roles => includes(roles, 'CARLIFE'))
        ? 'pending' : 'none';
}

function wiredState(list) {
    if (!Array.isArray(list)) return 'unknown';
    const roles = list.map(wiredRole);
    return roles.includes('active') ? 'active' : roles.includes('pending') ? 'pending' : 'none';
}

function anotherProjectionUsesDisplay(deviceList, allowIdleUsb = false) {
    const usbRoles = otherProjections.concat('CARLIFE');
    return wiredState(deviceList) !== 'none' || deviceList.some(row =>
        otherProjections.some(role => includes(row.active, role)) ||
        (row.present && includes(row.connectedTechnologies, 'USB') && usbRoles.some(role =>
            includes(row.active, role) ||
            (!allowIdleUsb && (includes(row.capabilities, role) || includes(row.configured, role))))));
}

function create(signals, wireless) {
    let device;
    let manager;
    let opening;
    let closed = false;
    let records = [];
    let unplug;
    let lastView = -Infinity;
    const now = signals.now || (() => {
        const time = process.hrtime();
        return time[0] * 1000 + Math.floor(time[1] / 1000000);
    });

    // A phone can briefly vanish during USB accessory negotiation. Require two
    // idle HMI readings across the same six-second window as auto-reconnect.
    async function observeUsb(list) {
        const state = wiredState(list);
        if (!signals.bridgeStatus || closed) return state;
        if (state !== 'none') {
            if (state !== 'unknown' || unplug) unplug = {};
            return state;
        }
        const check = unplug;
        if (!check) return state;
        if (check.busy) return 'unknown';
        check.busy = true;
        try {
            const active = await manager.getValue('sessionActive', 1500);
            if (closed || unplug !== check) return 'unknown';
            if (active !== false && active !== 0) { check.generation = 0; return 'unknown'; }
            // Avoid starting a wireless attempt while the bridge still reports USB.
            if (check.generation && now() - check.since < 6000) return 'unknown';
            const result = await signals.bridgeStatus(check.generation || 0);
            if (closed || unplug !== check) return 'unknown';
            if (result && result.factoryActive === false) unplug = undefined;
            else {
                check.generation = result && result.factoryActive === true &&
                    Number.isInteger(result.factoryGeneration) && result.factoryGeneration > 0 &&
                    result.factoryGeneration <= 0xffffffff ? result.factoryGeneration : 0;
                check.since = now();
                return 'unknown';
            }
        } catch (_) {
            check.generation = 0;
            return 'unknown';
        } finally { check.busy = false; }
        return state;
    }

    async function ready() {
        if (closed) throw Error('CARLIFE_CLOSED');
        if (!opening) opening = Promise.all([
            signals.proxy(deviceInterface, '1'),
            signals.proxy(managerInterface, 'CarLifeManagerInst1')
        ]).then(values => { device = values[0]; manager = values[1]; });
        try { await opening; }
        catch (error) { opening = null; throw error; }
    }

    async function status() {
        await ready();
        const values = await Promise.all([
            device.getValue('deviceList', 2500), device.getValue('enabledRoles', 2500)
        ]);
        const view = wireless ? await wireless.status() : {
            state: 'unavailable', canConnect: false, canDisconnect: false,
            message: '无线适配尚未完成实屏验证'};
        // With auto-connect off, USB can come and go while the app is closed.
        // Probe once when the page opens, never on each 1.5 s refresh or while
        // a wireless worker owns the single-client bridge.
        const time = now();
        if (signals.bridgeStatus && !unplug && time - lastView >= 6000 &&
            ['searching', 'available'].includes(view.state)) unplug = {};
        lastView = time;
        const usb = await observeUsb(values[0]);
        // An app action can race the background USB poll before the first
        // generation is known. Do not open a second client during that probe.
        const releasing = usb === 'unknown' && unplug && (unplug.busy || unplug.generation) && !view.canDisconnect;
        records = Array.isArray(values[0]) ? values[0] : [];
        const wired = records.filter(row => row.present && includes(row.connectedTechnologies, 'USB') &&
            includes(row.capabilities, 'CARLIFE'));
        const active = records.find(row => wiredRole(row) === 'active');
        const enabled = includes(values[1], 'CARLIFE');
        return {
            wired: {state: active ? 'connected' : wired.length ? 'available' : 'disconnected',
                name: active ? active.friendlyName : wired.length === 1 ? wired[0].friendlyName : '',
                message: !enabled ? '原厂 CarLife 功能尚未启用' : wired.length > 1 ? '请在原厂设备列表中选择手机' : '',
                canConnect: enabled && !active && wired.length === 1,
                canDisconnect: !!active},
            wireless: releasing ? {state:'unavailable', canConnect:false, canDisconnect:false,
                phones:[], releasingUsb:true, message:unplug.generation ?
                    '正在结束上次 USB 连接，请稍候' : '正在检查 USB 连接，请稍候'} : view
        };
    }

    async function connect(mode, deviceId, request) {
        if (mode === 'wireless') {
            if (!wireless) throw Error('WIRELESS_UNAVAILABLE');
            const view = await status();
            if (view.wireless.releasingUsb) {
                if (request && request.automatic) return;
                const error = Error('FACTORY_CARLIFE_RELEASING');
                error.userMessage = view.wireless.message;
                throw error;
            }
            if (view.wired.state === 'connected' || await manager.getValue('sessionActive', 2500)) {
                const error = Error('FACTORY_CARLIFE_IN_USE');
                error.userMessage = '请先退出当前 CarLife 会话。';
                throw error;
            }
            if (request && request.automatic &&
                anotherProjectionUsesDisplay(await device.getValue('deviceList', 2500), !!request.directPeer)) return;
            if (request && request.allowed && !request.allowed()) return;
            if (request && request.directPeer) return wireless.connectDirect(request.directPeer, request);
            return wireless.connect(deviceId, request);
        }
        if (mode !== 'wired') throw Error('INVALID_CONNECTION_MODE');
        const view = await status();
        if (!view.wired.canConnect || ['connected', 'connecting'].includes(view.wireless.state)) {
            throw Error('WIRED_DEVICE_NOT_READY');
        }
        const row = records.find(value => value.present && includes(value.connectedTechnologies, 'USB') &&
            includes(value.capabilities, 'CARLIFE'));
        if (!includes(row.configured, 'CARLIFE')) {
            const result = await device.callMethod('configureCapability', {uniqueID: row.uniqueID, capability: 'CARLIFE'}, 2500);
            if (!result || !['OK', 'COMPLETED', 0, 4].includes(result.Results)) throw Error('WIRED_CONFIGURE_FAILED');
        }
        // Enable only CarLife; the other configured phone roles are independent.
        await device.callMethod('enableCapability', {uniqueID: row.uniqueID, capability: 'CARLIFE'}, 2500);
    }

    async function disconnect(mode) {
        if (mode === 'wireless') {
            if (!wireless) throw Error('WIRELESS_UNAVAILABLE');
            return wireless.disconnect();
        }
        if (mode !== 'wired') throw Error('INVALID_CONNECTION_MODE');
        await status();
        const active = records.filter(row => includes(row.connectedTechnologies, 'USB') && includes(row.active, 'CARLIFE'));
        if (active.length !== 1) throw Error('WIRED_SESSION_NOT_CONFIRMED');
        const result = await device.callMethod('disableCapability', {uniqueID: active[0].uniqueID, capability: 'CARLIFE'}, 2500);
        if (!result || !['OK', 'COMPLETED', 'DISCONNECTED', 0, 4, 5].includes(result.Results)) throw Error('WIRED_DISCONNECT_FAILED');
    }

    async function openFactory() {
        await ready();
        if (await manager.getValue('sessionActive', 2500)) {
            return manager.callMethod('requestProjectedUi', {appModule: 'CarLife'}, 2500);
        }
        // Do not force a projection surface without a native session: that produces a black screen.
        return device.callMethod('addNewDevice', {capability: 'CARLIFE'}, 2500);
    }

    async function pairBMW(isCurrent = () => true) {
        await ready();
        if (isCurrent() && !closed) return device.callMethod('addNewDevice', {capability: 'BT_ALL'}, 2500);
    }

    async function showAutomatically(isCurrent, direct = false) {
        await ready();
        const deadline = Date.now() + 1600;
        while (!closed && isCurrent()) {
            const [list, active, visible] = await Promise.all([
                device.getValue('deviceList', 2500),
                manager.getValue('sessionActive', 2500),
                manager.getValue('projectedUiActive', 2500)
            ]);
            if (closed || !isCurrent() || visible || anotherProjectionUsesDisplay(list, direct)) return;
            if (active) {
                await manager.callMethod('requestProjectedUi', {appModule: 'CarLife'}, 2500);
                return;
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) return;
            // The first frame can arrive before the native session event reaches the HMI proxy.
            await new Promise(resolve => setTimeout(resolve, Math.min(200, remaining)));
        }
    }

    function close() {
        closed = true;
        if (wireless && wireless.close) wireless.close();
        for (const proxy of [device, manager]) {
            if (proxy && proxy.shutdown) Promise.resolve(proxy.shutdown()).catch(() => {});
        }
    }
    async function usbState() {
        await ready();
        return observeUsb(await device.getValue('deviceList', 1500));
    }

    async function canStartDirect() {
        await ready();
        const [list, active, view] = await Promise.all([
            device.getValue('deviceList', 2500), manager.getValue('sessionActive', 2500), wireless.status()
        ]);
        return !closed && !active && ['searching', 'available'].includes(view.state) &&
            !anotherProjectionUsesDisplay(list, true);
    }

    return {usbState, status, connect, disconnect, openFactory, pairBMW, showAutomatically, canStartDirect, close};
}

module.exports = {create};
