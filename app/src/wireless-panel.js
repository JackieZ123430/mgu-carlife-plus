'use strict';

const {createSelector} = require('./selector');

const pageId = 8;
const titleId = 9;
const statusId = 10;
const hintId = 22;
const authorId = 24;
const repositoryId = 25;
const buttonIds = [11, 12, 13, 14, 15, 16];

function component(id, control, widget, focusable) {
    return '<component id="' + id + '" type="' + control + '" widget="' + widget + '">' +
        '<property id="2" value="1"/><property id="3" value="' + focusable + '"/>' +
        '</component>';
}

const layoutXml = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<application><container id="' + pageId + '" type="state" widget="LT_State_Wide">' +
    '<layoutGroup id="17" name="List"><property id="3" value="1"/>' +
    component(hintId, 'label', 'LT_Label_1Row', 0) +
    component(statusId, 'label', 'LT_Label_1Row', 0) +
    buttonIds.map(id => component(id, 'button', 'LT_Button_1Row', 2)).join('') +
    component(authorId, 'label', 'LT_Label_1Row', 0) +
    component(repositoryId, 'label', 'LT_Label_1Row', 0) +
    '</layoutGroup><layoutGroup id="19" name="Titlebar"><component id="' + titleId +
    '" type="title"><property id="2" value="1"/></component></layoutGroup></container></application>';

const unsigned = value => ({unsignedInteger32Value: {value}});
const string = value => ({stringUtf8Value: value});

function setText(componentId, value, cell = 'Text') {
    return {dataModelUpdate: {componentId, dataModel: [
        new Map([[4, unsigned(1)]]),
        new Map([[0, string(value)], [1, unsigned(0)], [2, unsigned(0)], [3, string(cell)]])
    ]}};
}

function setVisible(componentId, visible) {
    return {propertyUpdate: {componentId, propertyMap: new Map([
        [2, new Map([[0, unsigned(visible ? 1 : 0)], [1, unsigned(2)]])]
    ])}};
}

function previewPackage() {
    // P18 factory resource ID. No image files are fetched or bundled.
    return {updatePackage: [{dataModelUpdate: {componentId: 18, dataModel: [
        new Map([[4, unsigned(1)]]),
        new Map([[0, unsigned(0x50000ea6)], [1, unsigned(1)], [2, unsigned(0)], [3, string('Graphic')]])
    ]}}]};
}

// Keep unrecognised messages intact when paired with a newer receiver.
const shortMessages = new Map([
    ['选择手机，出画后将记住这台手机并检查 BMW 蓝牙配对', '选手机，出画后记住并检查配对'],
    ['原车 CarLife 正在使用，已停止无线连接', '原车 CarLife 正在使用'],
    ['手机未开始投屏，已结束等待；请确认手机无线连接和 Wi-Fi 后重试', '投屏超时，请检查手机和 Wi-Fi'],
    ['手机拒绝了本次连接认证，请检查手机提示后重试', '手机拒绝连接，请查看手机提示'],
    ['手机 CarLife 协议版本不匹配，连接已结束', '手机 CarLife 版本不匹配'],
    ['已发现手机，请让手机重新连接车机热点后再试', '请让手机重新连接车机热点'],
    ['手机的 Wi-Fi 地址已变化，请重新选择手机', '手机地址已变化，请重新选择'],
    ['车机热点连接未建立，请重新选择手机', '热点未连通，请重新选择手机'],
    ['手机未开放 CarLife 无线服务，请打开手机 CarLife+ 的无线连接后重试', '请打开手机 CarLife+ 无线连接'],
    ['无法连接手机，请检查手机与车机的 Wi-Fi 连接', '请检查手机和车机的 Wi-Fi'],
    ['请在原车媒体菜单中选择已连接手机的蓝牙音频', '请在原车媒体中选手机蓝牙音频'],
    ['正在确认手机的 Wi-Fi 地址，请稍后再选。', '正在确认手机地址，请稍后再选']
]);

async function attachWirelessPanel(remote, backend, onError) {
    let pending = Promise.resolve();
    let actionRows = [];
    let generation = 0;
    let activeGeneration;

    function accept(result, name) {
        if (result.RemoteError !== 'STATUS_OK' && result.RemoteError !== 0) {
            throw Error(name + ' returned ' + result.RemoteError);
        }
    }

    async function call(name, params) {
        accept(await remote.callMethod(name, params, 2500), name);
    }

    function leave() {
        ++generation;
        activeGeneration = undefined;
        actionRows = [];
        selector.leave();
    }

    async function close() {
        leave();
        await pending.catch(() => {});
        await call('closeState', {remoteStateId: pageId});
    }

    const selector = createSelector({
        narrow: !!remote.hasPreview,
        get width() { return remote.displayWidth ? remote.displayWidth() : remote.width; },
        render(model) {
            const candidate = generation;
            const buttons = model.rows.filter(row => row.kind !== 'back').slice(0, buttonIds.length);
            pending = pending.catch(() => {}).then(async () => {
                if (candidate !== generation) return;
                actionRows = [];
                const updates = [
                    setText(titleId, model.page === 'help' ? '使用说明' : '百度 CarLife（无线）'),
                    setText(hintId, model.hint || (remote.hasPreview && model.phase === 'searching' ?
                        '在同一 Wi-Fi 下打开手机 CarLife+' : model.phase === 'connected' ? '无线投屏' :
                        model.phase === 'connecting' ? '请留意手机上的连接提示' :
                        model.phase === 'available' ? '选择要连接的手机' : '请在手机上打开 CarLife+')),
                    setText(authorId, 'GitHub: JackieZ123430'),
                    setText(repositoryId, remote.hasPreview ? 'JackieZ123430/mgu-carlife-plus' :
                        'https://github.com/JackieZ123430/mgu-carlife-plus'),
                    setVisible(statusId, model.phase !== 'available' || !buttons.length || model.actionError),
                    setText(statusId, (remote.hasPreview && shortMessages.get(model.message)) ||
                        model.message || '正在搜索设备…')
                ];
                if (remote.hasPreview) {
                    const manage = model.phase === 'connected' || model.phase === 'connecting' || model.phase === 'cancelling';
                    updates.push(setText(21, model.page === 'help' ? '操作指南' : '提示'),
                        setText(23, model.page === 'help' ? '操作' : manage ? '当前连接' : '附近设备'));
                }
                buttonIds.forEach((id, index) => {
                    updates.push(setVisible(id, index < buttons.length));
                    if (buttons[index]) updates.push(setText(id, buttons[index].label, remote.buttonCell));
                });
                await call('update', {updatePackage: updates});
                if (candidate === generation) actionRows = buttons;
            });
            pending.catch(onError);
        },
        dismiss: close
    }, backend);

    await remote.subscribe({name: 'notify', onReceive(event) {
        if (activeGeneration !== generation) return;
        if (event.eventType === 'VISIBLE' && event.sourceId === pageId) {
            const value = event.parameterMap instanceof Map && event.parameterMap.get(0);
            if (value && value.booleanValue === false) leave();
            return;
        }
        if (event.eventType !== 'ACTION') return;
        const index = buttonIds.indexOf(event.sourceId);
        const row = actionRows[index];
        if (row) Promise.resolve().then(row.run).catch(onError);
    }});

    return {
        async open() {
            if (activeGeneration !== undefined) return;
            activeGeneration = ++generation;
            const openingGeneration = activeGeneration;
            try {
                await selector.openWireless();
                await pending;
                if (activeGeneration !== openingGeneration || generation !== openingGeneration) return;
                await call('openState', {remoteStateId: pageId});
                // A missing illustration must never suppress an action or delay opening.
                if (generation === openingGeneration && remote.updatePreview) {
                    Promise.resolve().then(() => {
                        if (generation === openingGeneration) return remote.updatePreview(previewPackage());
                    }).catch(onError);
                }
            } catch (error) {
                leave();
                throw error;
            }
        },
        close,
        leave
    };
}

module.exports = {layoutXml, attachWirelessPanel};
