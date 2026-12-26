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

const page = 'CarLifeWireless';
const components = {
    9: 'Title',
    10: 'Status',
    11: 'Action1',
    12: 'Action2',
    13: 'Action3',
    14: 'Action4',
    15: 'Action5',
    16: 'Action6',
    22: 'Hint',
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

function panelRemote(rhmi, open) {
    let lastUpdate;
    function component(id) {
        const value = rhmi.getByName(components[id]);
        if (!value) throw Error('RHMI component missing: ' + id);
        return value;
    }

    async function write(args) {
        // The native wireless page sends the RHMI row counts and cell values together.
        if (rhmi.rhmiApplicationProxy) {
            const result = await rhmi.rhmiApplicationProxy.update(args);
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
        const rhmi = this.rhmiApplication ||
            (this.getRhmiApplication ? await this.getRhmiApplication() : undefined);
        if (rhmi) {
            const [entry] = await this.getEntryPoints();
            if (!entry) throw Error('The OAP manager did not supply the CarLife entry');
            const {uuid} = entry.getDescription();
            this.entryUuid = uuid;
            await entry.init();
            const state = rhmi.getByName(page);
            if (!state) throw Error('The CarLife RHMI page was not loaded');
            await state.updateResources();
            if (rhmi.flush) await rhmi.flush();
            await rhmi.mapEntryState(uuid, state);
            this.backend = createAppBackend();
            this.panel = await attachWirelessPanel(
                panelRemote(rhmi, () => rhmi.openEntryState(uuid)), this.backend, report);
            state.on('visible', event => {
                if (isHidden(event)) {
                    Promise.resolve().then(() => this.unregisterHmiVisible()).catch(report);
                } else if (event && event.visible) {
                    Promise.resolve().then(() => this.registerHmiVisible()).catch(report);
                }
            });
        }
        const last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        if (this.panel && last === this.entryUuid) await this.registerActive();
        await this.initialized();
        if (last) await this.openPanel(last);
    }

    async openPanel(uuid) {
        if (!this.panel || uuid !== this.entryUuid) return;
        await this.registerActive();
        this.backend.wake().catch(report);
        await this.panel.open();
    }
}

const app = new CarLifeApplication();
app.start().then(() => app.initializeCarLife()).catch(report);
