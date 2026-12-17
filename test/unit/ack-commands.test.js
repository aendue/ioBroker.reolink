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

const accepted = { cmd: 'Set', code: 0, value: { rspCode: 200 } };
const refused = { cmd: 'Set', code: 1, error: { detail: 'not support', rspCode: -9 } };

/** An adapter whose camera answers every command with `answer` */
function fixture(answer = accepted) {
    const adapter = createAdapter();
    adapter.config = { cameraChannel: 0, cameraUser: 'admin', cameraPassword: 'secret' };
    adapter.log = { info() {}, warn() {}, debug() {}, error() {} };
    const writes = [];
    const sent = [];
    adapter.setState = async (id, val, ack) => writes.push({ id, val, ack });
    adapter.setStateAsync = adapter.setState;
    adapter.reolinkApiClient = {
        post: async (_url, command) => {
            sent.push(command[0].param);
            return { status: 200, data: [answer] };
        },
        get: async () => ({ status: 200, data: [answer] }),
    };
    return { adapter, writes, sent };
}

const command = val => ({ val, ack: false, ts: Date.now(), lc: Date.now(), from: 'system.adapter.javascript.0' });

describe('Commands are confirmed with ack', () => {
    it('confirms the value that the camera took over', async () => {
        const { adapter, writes, sent } = fixture();
        await adapter.onStateChange('reolink.0.settings.switchLed', command('true'));
        await adapter.onStateChange('reolink.0.settings.ledBrightness', command('50'));
        await adapter.onStateChange('reolink.0.settings.ir', command('On'));
        await adapter.onStateChange('reolink.0.settings.playAlarm', command(3));
        expect(sent).to.have.lengthOf(4);
        expect(sent[3]).to.include({ alarm_mode: 'times', times: 3 });
        expect(writes).to.deep.equal([
            { id: 'reolink.0.settings.switchLed', val: true, ack: true },
            { id: 'reolink.0.settings.ledBrightness', val: 50, ack: true },
            { id: 'reolink.0.settings.ir', val: 'On', ack: true },
            { id: 'reolink.0.settings.playAlarm', val: 3, ack: true },
        ]);
    });

    it('confirms 0 for the alarm without playing it', async () => {
        const { adapter, writes, sent } = fixture();
        await adapter.onStateChange('reolink.0.settings.playAlarm', command(0));
        expect(sent).to.deep.equal([]);
        expect(writes).to.deep.equal([{ id: 'reolink.0.settings.playAlarm', val: 0, ack: true }]);
    });

    it('resets a trigger when it is done and stops the patrol with false', async () => {
        const { adapter, writes, sent } = fixture();
        await adapter.onStateChange('reolink.0.settings.ptzCheck', command(true));
        await adapter.onStateChange('reolink.0.settings.ptzPatrol', command(false));
        expect(sent[1]).to.include({ op: 'StopPatrol' });
        expect(writes).to.deep.equal([
            { id: 'reolink.0.settings.ptzCheck', val: false, ack: true },
            { id: 'reolink.0.settings.ptzPatrol', val: false, ack: true },
        ]);
    });

    it('does not confirm a command that the camera refused', async () => {
        const { adapter, writes, sent } = fixture(refused);
        await adapter.onStateChange('reolink.0.settings.switchLed', command(true));
        await adapter.onStateChange('reolink.0.settings.playAlarm', command(2));
        expect(sent).to.have.lengthOf(2);
        expect(writes).to.deep.equal([]);
    });

    it('does not confirm a command when the camera cannot be reached', async () => {
        const { adapter, writes } = fixture();
        adapter.reolinkApiClient.post = async () => {
            throw new Error('connect ECONNREFUSED');
        };
        await adapter.onStateChange('reolink.0.settings.switchLed', command(true));
        expect(writes).to.deep.equal([]);
    });

    it('ignores its own confirmations', async () => {
        const { adapter, writes, sent } = fixture();
        await adapter.onStateChange('reolink.0.settings.switchLed', { ...command(true), ack: true });
        expect(sent).to.deep.equal([]);
        expect(writes).to.deep.equal([]);
    });
});
