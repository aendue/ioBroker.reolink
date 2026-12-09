const { expect } = require('chai');
const { EventEmitter } = require('node:events');

// Load the real adapter with only its ioBroker runtime replaced. No controller or camera is started.
const corePath = require.resolve('@iobroker/adapter-core');
const mainPath = require.resolve('../../build/main');
const savedCore = require.cache[corePath];
const savedMain = require.cache[mainPath];
let createAdapter;
try {
    require.cache[corePath] = {
        id: corePath,
        filename: corePath,
        loaded: true,
        exports: {
            Adapter: class extends EventEmitter {},
        },
    };
    delete require.cache[mainPath];
    createAdapter = require(mainPath);
} finally {
    if (savedCore) require.cache[corePath] = savedCore;
    else delete require.cache[corePath];
    if (savedMain) require.cache[mainPath] = savedMain;
    else delete require.cache[mainPath];
}

function fixture(channel = 0) {
    const adapter = createAdapter();
    adapter.config = { cameraChannel: channel, apiRefreshInterval: 10 };
    adapter.log = { info() {}, warn() {}, debug() {} };
    const writes = [];
    const polls = [];
    adapter.setStateAsync = async (id, state) => writes.push({ id, state });
    adapter.setTimeout = () => 1;
    adapter.clearTimeout = () => undefined;
    for (const method of ['getMdState', 'getAiState', 'getAiCfg', 'getWhiteLed', 'getMailNotification']) {
        adapter[method] = async () => polls.push(method);
    }
    adapter.onvifConnected = true;
    adapter.lastMotionPoll = Date.now();
    adapter.lastAiStatePoll = Date.now();
    adapter.supportedAiEventKinds.add('people');
    return { adapter, writes, polls };
}

const event = changes => ({ kind: 'motion', channel: 0, state: true, topic: 'Motion', ...changes });

describe('ONVIF event handling and polling', () => {
    it('ignores other channels and ambiguous sources, keeping API polling active', async () => {
        for (const channel of [1, undefined]) {
            const { adapter, writes, polls } = fixture();
            await adapter.handleOnvifEvent(event({ channel }));
            await adapter.handleOnvifEvent(event({ channel, kind: 'people' }));
            await adapter.refreshState('test');
            expect(writes).to.deep.equal([]);
            expect(adapter.onvifEventKinds.size).to.equal(0);
            expect(polls).to.include('getMdState');
            expect(polls).to.include('getAiState');
        }
    });

    it('does not reduce polling for events without a valid state', async () => {
        const { adapter, writes, polls } = fixture();
        await adapter.handleOnvifEvent(event({ state: undefined }));
        await adapter.handleOnvifEvent(event({ kind: 'people', state: undefined }));
        await adapter.refreshState('test');
        expect(writes).to.deep.equal([]);
        expect(adapter.onvifEventKinds.size).to.equal(0);
        expect(polls).to.include('getMdState');
        expect(polls).to.include('getAiState');
    });

    it('applies matching-channel events, slows covered polling and retains light polling', async () => {
        const { adapter, writes, polls } = fixture('3');
        await adapter.handleOnvifEvent(event({ channel: 3, state: false }));
        await adapter.handleOnvifEvent(event({ channel: 3, kind: 'people' }));
        await adapter.refreshState('test');
        expect(writes).to.deep.equal([
            { id: 'sensor.motion', state: { val: false, ack: true } },
            { id: 'sensor.people.state', state: { val: true, ack: true } },
        ]);
        expect(polls).not.to.include('getMdState');
        expect(polls).not.to.include('getAiState');
        expect(polls).to.include('getWhiteLed');
    });

    it('requires fresh valid events after a connection failure', async () => {
        const { adapter, polls } = fixture();
        await adapter.handleOnvifEvent(event());
        await adapter.handleOnvifEvent(event({ kind: 'people' }));
        adapter.handleOnvifError(new Error('connection lost'));
        adapter.onvifConnected = true;
        await adapter.refreshState('test');
        expect(adapter.onvifEventKinds.size).to.equal(0);
        expect(polls).to.include('getMdState');
        expect(polls).to.include('getAiState');
    });

    it('does not mark an event kind as covered when writing the state fails', async () => {
        const { adapter } = fixture();
        adapter.setStateAsync = async () => {
            throw new Error('write failed');
        };
        let error;
        try {
            await adapter.handleOnvifEvent(event());
        } catch (caught) {
            error = caught;
        }
        expect(error.message).to.equal('write failed');
        expect(adapter.onvifEventKinds.size).to.equal(0);
    });
});
