const path = require('path');
const assert = require('node:assert/strict');
const { tests } = require('@iobroker/testing');

// Validate the package files
tests.packageFiles(path.join(__dirname, '..'));

describe('Information object hierarchy', () => {
    it('defines an info channel before the connection state', () => {
        const { instanceObjects } = require('../io-package.json');
        const channelIndex = instanceObjects.findIndex(object => object._id === 'info');
        const stateIndex = instanceObjects.findIndex(object => object._id === 'info.connection');
        assert.ok(channelIndex >= 0, 'Missing info channel');
        assert.equal(instanceObjects[channelIndex].type, 'channel');
        assert.ok(stateIndex > channelIndex);
        assert.equal(instanceObjects[stateIndex].type, 'state');
    });
});
