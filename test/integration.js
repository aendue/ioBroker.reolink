const path = require('path');
const assert = require('node:assert/strict');
const { tests } = require('@iobroker/testing');

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Information channel', getHarness => {
            it('installs the info channel and connection state', async () => {
                const harness = getHarness();
                assert.equal((await harness.objects.getObjectAsync('reolink.0.info'))?.type, 'channel');
                assert.equal((await harness.objects.getObjectAsync('reolink.0.info.connection'))?.type, 'state');
            });

            it('restores a missing info channel on startup without deleting existing children', async function () {
                this.timeout(60000);
                const harness = getHarness();
                const parentId = 'reolink.0.info';
                const childId = `${parentId}.neolink_status`;
                const instance = await harness.getAdapterConfig('reolink');
                // No camera or credentials: the adapter cannot contact a real camera or start neolink.
                assert.equal(instance.native.cameraIp, '');
                assert.equal(instance.native.cameraUser, '');
                assert.equal(instance.native.cameraPassword, '');

                await harness.objects.delObjectAsync(parentId);
                assert.ok(!(await harness.objects.getObjectAsync(parentId)));
                // Simulate an existing battery camera status child with no parent channel.
                await harness.objects.setObjectAsync(childId, {
                    type: 'state',
                    common: { name: 'Neolink Status', type: 'string', role: 'info.status', read: true, write: false },
                    native: {},
                });
                await harness.states.setStateAsync(childId, { val: 'stopped', ack: true });

                await harness.startAdapterAndWait();
                assert.equal((await harness.objects.getObjectAsync(parentId))?.type, 'channel');
                assert.equal((await harness.objects.getObjectAsync(`${parentId}.connection`))?.type, 'state');
                assert.equal((await harness.objects.getObjectAsync(childId))?.type, 'state');
                const state = await harness.states.getStateAsync(childId);
                assert.equal(state?.val, 'stopped');
                assert.equal(state?.ack, true);
                await harness.stopAdapter();
            });
        });
    },
});
