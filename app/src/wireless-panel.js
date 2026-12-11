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
    component(statusId, 'label', 'LT_Label_1Row', 0) +
    buttonIds.map(id => component(id, 'button', 'LT_Button_1Row', 2)).join('') +
    component(hintId, 'label', 'LT_Label_3Row_1TextDyn', 0) +
    component(authorId, 'label', 'LT_Label_1Row', 0) +
    component(repositoryId, 'label', 'LT_Label_1Row', 0) +
    '</layoutGroup><layoutGroup id="19" name="Titlebar"><component id="' + titleId +
    '" type="title"><property id="2" value="1"/></component></layoutGroup></container></application>';

const unsigned = value => ({unsignedInteger32Value: {value}});
const string = value => ({stringUtf8Value: value});

function setText(componentId, value) {
    return {dataModelUpdate: {componentId, dataModel: [
        new Map([[4, unsigned(1)]]),
        new Map([[0, string(value)], [1, unsigned(0)], [2, unsigned(0)], [3, string('Text')]])
    ]}};
}

function setVisible(componentId, visible) {
    return {propertyUpdate: {componentId, propertyMap: new Map([
        [2, new Map([[0, unsigned(visible ? 1 : 0)], [1, unsigned(2)]])]
    ])}};
}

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
        render(model) {
            const candidate = generation;
            const controls = model.rows.filter(row => row.kind !== 'back');
            const buttons = controls.slice(0, buttonIds.length);
            const cancel = controls.find(row => row.kind === 'cancel');
            if (cancel && !buttons.includes(cancel)) buttons[buttonIds.length - 1] = cancel;
            pending = pending.catch(() => {}).then(async () => {
                if (candidate !== generation) return;
                actionRows = [];
                const updates = [
                    setText(titleId, '\u767e\u5ea6 CarLife+'),
                    setText(hintId, '1. \u624b\u673a\u548c\u8f66\u673a\u8fde\u63a5\u540c\u4e00 Wi-Fi\n2. \u6253\u5f00\u624b\u673a CarLife \u8fde\u63a5\u529f\u80fd\n3. \u5728\u4e0a\u65b9\u9009\u62e9\u624b\u673a'),
                    setText(authorId, 'GitHub: JackieZ123430'),
                    setText(repositoryId, 'https://github.com/JackieZ123430/mgu-carlife-plus'),
                    setVisible(statusId, !['connecting', 'connected', 'cancelling'].includes(model.phase)),
                    setText(statusId, model.actionError || ['loading', 'unavailable'].includes(model.phase) ?
                        model.message : '\u641c\u7d22\u8bbe\u5907\u2026')
                ];
                buttonIds.forEach((id, index) => {
                    updates.push(setVisible(id, index < buttons.length));
                    if (buttons[index]) updates.push(setText(id, buttons[index].label));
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
