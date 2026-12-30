'use strict';

// The locally extracted SDK lives outside the app's node_modules tree.
// Resolve its native bindings from the firmware, as stock BMW apps do.
const platform = require('/var/opt/jackiez-carlife-receiver/sdk/platform.json');
const id8 = platform.hmi === 'ID8';
const modules = id8 ? '/usr/lib/oap-mainapp21/node_modules' : '/usr/lib/oap-mainapp/node_modules';
process.env.NODE_PATH = ['/usr/lib', modules, process.env.NODE_PATH || ''].filter(Boolean).join(':');
require('module').Module._initPaths();
let OnlineApp;
try { OnlineApp = require('/var/opt/jackiez-carlife-receiver/sdk').OnlineApp; }
catch (error) { report(error); throw error; }
const {attachWirelessPanel} = require('./wireless-panel');
const {createAppBackend} = require('./app-backend');

const widePage = 'CarLifeWireless';
const splitPage = 'CarLifeWirelessSplit';
const components = {
    9: 'Title',
    10: 'Status',
    11: 'Action1',
    12: 'Action2',
    13: 'Action3',
    14: 'Action4',
    15: 'Action5',
    16: 'Action6',
    18: 'PhonePreview',
    21: 'HintHeader',
    22: 'Hint',
    23: 'DevicesHeader',
    24: 'Author',
    25: 'Repository'
};
function report(error) {
    console.error('CarLife UI: ' + (error && error.message || error));
    try {
        require('fs').appendFileSync('/var/opt/public/oap/oap_' + process.getuid() + '/data/carlife-startup.log',
            new Date().toISOString() + ' ' + (error && error.stack || error) + '\n', {mode: 0o600});
    } catch (_) {}
}
const isHidden = event => event && (event.visible === false || event.visible === 0);

function panelRemote(rhmi, open, page) {
    let lastUpdate;
    const hasPreview = page === splitPage;
    function component(id) {
        const value = rhmi.getByName((hasPreview ? 'Split' : '') + components[id]);
        if (!value) throw Error('RHMI component missing: ' + id);
        return value;
    }

    async function write(args) {
        // The native wireless page sends the RHMI row counts and cell values together.
        if (rhmi.rhmiApplicationProxy) {
            // The two native states share a renderer, but never share a
            // component ID. Don't mutate the saved model on the post-open flush.
            const packet = hasPreview ? {updatePackage: args.updatePackage.map(item => {
                const key = item.propertyUpdate ? 'propertyUpdate' : 'dataModelUpdate';
                return {[key]: Object.assign({}, item[key], {componentId: item[key].componentId + 100})};
            })} : args;
            const result = await rhmi.rhmiApplicationProxy.update(packet);
            if (result.RemoteError !== 'STATUS_OK' && result.RemoteError !== 0) {
                throw Error('RHMI update returned ' + result.RemoteError);
            }
            return;
        }
        await Promise.all(args.updatePackage.map(async update => {
            if (update.propertyUpdate) {
                const {componentId, propertyMap} = update.propertyUpdate;
                await component(componentId).setProperty(
                    'Visible', propertyMap.get(2).get(0).unsignedInteger32Value.value, 'UInt');
            } else {
                const {componentId, dataModel} = update.dataModelUpdate;
                await component(componentId).setValue(0, dataModel[1].get(3).stringUtf8Value, dataModel[1].get(0).stringUtf8Value, 'Text');
            }
        }));
    }

    return {
        buttonCell: id8 ? 'PrimaryText' : 'Text',
        hasPreview,
        // Numeric stock resources require the batch proxy. A component-only
        // SDK still receives the normal buttons and labels.
        updatePreview: hasPreview && rhmi.rhmiApplicationProxy ? write : null,
        async subscribe(subscription) {
            rhmi.getByName(page).on('visible', event => {
                if (isHidden(event)) {
                    subscription.onReceive({
                        eventType: 'VISIBLE', sourceId: 8,
                        parameterMap: new Map([[0, {booleanValue: false}]])
                    });
                }
            });
            for (let id = 11; id <= 16; id += 1) {
                component(id).on('action', () => subscription.onReceive({eventType: 'ACTION', sourceId: id}));
            }
        },
        async callMethod(method, args) {
            if (method === 'openState') {
                await open();
                if (lastUpdate) await write(lastUpdate);
            } else if (method === 'closeState') await rhmi.closeState(page);
            else if (method === 'update') {
                lastUpdate = args;
                await write(args);
            } else throw Error('Unexpected panel method ' + method);
            return {RemoteError: 'STATUS_OK'};
        }
    };
}

class CarLifeApplication extends OnlineApp {
    constructor() {
        super();
        this.on('error', report);
        this.on('entryPointExecute', uuid => this.openPanel(uuid).catch(report));
        this.on('shutdown', () => {
            if (this.panel) this.panel.leave();
            Promise.resolve().then(() => this.destroyBundles()).catch(report).then(() => process.exit(0));
        });
    }

    async initializeCarLife() {
        // MainApp also starts the application to register it after an update.
        // CONFIG_STATE deliberately has no RHMI window or executable entry.
        if (this.startReason === 'CONFIG_STATE' && !this.rhmiApplication) {
            await this.initialized();
            return;
        }
        const rhmi = this.rhmiApplication ||
            (this.getRhmiApplication ? await this.getRhmiApplication() : undefined);
        if (rhmi) {
            const [entry] = await this.getEntryPoints();
            if (!entry) throw Error('The OAP manager did not supply the CarLife entry');
            const {uuid} = entry.getDescription();
            this.entryUuid = uuid;
            await entry.init();
            this.carLifeRhmi = rhmi;
            this.backend = createAppBackend();
            this.panels = new Map();
            await this.chooseLayout();
        }
        const last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        if (this.panel && last === this.entryUuid) await this.registerActive();
        await this.initialized();
        if (last) await this.openPanel(last, true);
    }

    async bindLayout(page, width) {
        this.displayWidth = width;
        if (this.currentPage === page && this.panel) return;
        const rhmi = this.carLifeRhmi;
        const state = rhmi.getByName(page);
        if (!state) throw Error('Missing CarLife page ' + page);
        await state.updateResources();
        if (rhmi.flush) await rhmi.flush();
        let panel = this.panels.get(page);
        if (!panel) {
            const remote = panelRemote(rhmi, () => rhmi.openEntryState(this.entryUuid), page);
            remote.displayWidth = () => this.displayWidth;
            // Preserve active controls if this firmware rejects the stock
            // illustration. Use the native wide page on the next open.
            if (remote.updatePreview) {
                const update = remote.updatePreview;
                remote.updatePreview = args => update(args).catch(error => {
                    this.disableSplit = true;
                    throw error;
                });
            }
            panel = await attachWirelessPanel(remote, this.backend, report);
            this.panels.set(page, panel);
            state.on('visible', event => {
                if (this.panel !== panel) return;
                if (isHidden(event)) {
                    Promise.resolve().then(() => this.unregisterHmiVisible()).catch(report);
                } else if (event && event.visible) {
                    Promise.resolve().then(() => this.registerHmiVisible()).catch(report);
                }
            });
        }
        await rhmi.mapEntryState(this.entryUuid, state);
        if (this.panel) this.panel.leave();
        this.panel = panel;
        this.currentPage = page;
    }

    async chooseLayout() {
        let mode;
        const rhmi = this.carLifeRhmi;
        if (!id8 && !this.disableSplit && this.backend.display && rhmi.rhmiApplicationProxy) {
            try { mode = await this.backend.display(); } catch (_) { /* Receiver is still starting. */ }
            if (mode && mode.width >= 1440 && mode.height >= 540 && mode.width >= 2.1 * mode.height) {
                try {
                    if (Object.keys(components).every(id => rhmi.getByName('Split' + components[id]))) {
                        return await this.bindLayout(splitPage, mode.width);
                    }
                } catch (error) {
                    this.disableSplit = true;
                    report(error);
                }
            }
        }
        return this.bindLayout(widePage, mode && mode.width);
    }

    async openPanel(uuid, initial) {
        if (!this.panel || uuid !== this.entryUuid || this.opening) return;
        this.opening = true;
        try {
            await this.registerActive();
            this.backend.wake().catch(report);
            if (!initial) await this.chooseLayout();
            try { await this.panel.open(); }
            catch (error) {
                if (this.currentPage !== splitPage) throw error;
                report(error);
                this.disableSplit = true;
                await this.bindLayout(widePage);
                await this.panel.open();
            }
        } finally { this.opening = false; }
    }
}

const app = new CarLifeApplication();
app.start().then(() => app.initializeCarLife()).catch(report);
