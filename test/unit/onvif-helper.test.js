const { expect } = require('chai');

const { OnvifHelper } = require('../../build/onvif-helper');

function createMessage(topic, value = true) {
    return {
        topic: { _: topic },
        message: {
            message: {
                $: {
                    UtcTime: '2026-11-16T15:50:50.000Z',
                    PropertyOperation: 'Changed',
                },
                source: {
                    simpleItem: { $: { Name: 'Source', Value: '000' } },
                },
                data: {
                    simpleItem: { $: { Name: 'State', Value: value } },
                },
            },
        },
    };
}

function parse(topic, value = true) {
    const helper = new OnvifHelper(
        { host: 'camera.invalid', port: 8000, username: 'user', password: 'secret' },
        () => undefined,
        () => undefined,
    );

    return helper.parseEvent(createMessage(topic, value));
}

describe('ONVIF Helper', () => {
    it('parses state and notification metadata', () => {
        const event = parse('tns1:RuleEngine/MyRuleDetector/PeopleDetect');

        expect(event.kind).to.equal('people');
        expect(event.channel).to.equal(0);
        expect(event.state).to.equal(true);
        expect(event.timestamp).to.equal('2026-11-16T15:50:50.000Z');
        expect(event.operation).to.equal('Changed');
        expect(event.items).to.deep.include({ name: 'Source', value: '000' });
    });

    it('classifies all state topics used by the adapter', () => {
        const topics = [
            ['tns1:RuleEngine/CellMotionDetector/Motion', 'motion'],
            ['tns1:VideoSource/MotionAlarm', 'motion'],
            ['tns1:RuleEngine/MyRuleDetector/PeopleDetect', 'people'],
            ['tns1:RuleEngine/MyRuleDetector/VehicleDetect', 'vehicle'],
            ['tns1:RuleEngine/MyRuleDetector/DogCatDetect', 'dogCat'],
            ['tns1:RuleEngine/MyRuleDetector/FaceDetect', 'face'],
            ['tns1:RuleEngine/MyRuleDetector/Visitor', 'visitor'],
            ['tns1:RuleEngine/MyRuleDetector/Package', 'unknown'],
        ];

        for (const [topic, kind] of topics) {
            expect(parse(topic).kind, topic).to.equal(kind);
        }
    });

    it('preserves false event states', () => {
        expect(parse('tns1:VideoSource/MotionAlarm', false).state).to.equal(false);
    });

    it('parses numeric Reolink channel tokens without assuming one-based numbering', () => {
        const helper = new OnvifHelper(
            {},
            () => undefined,
            () => undefined,
        );
        for (const name of ['Source', 'VideoSourceConfigurationToken', 'VideoSourceToken']) {
            const message = createMessage('tns1:VideoSource/MotionAlarm');
            message.message.message.source.simpleItem.$ = { Name: name, Value: '003' };
            expect(helper.parseEvent(message).channel).to.equal(3);
        }
    });

    it('rejects missing, invalid and conflicting channel tokens', () => {
        const helper = new OnvifHelper(
            {},
            () => undefined,
            () => undefined,
        );
        for (const value of ['', '-1', '1.5', '000junk', 'VideoSource_1', '9007199254740992']) {
            const message = createMessage('tns1:VideoSource/MotionAlarm');
            message.message.message.source.simpleItem.$.Value = value;
            expect(helper.parseEvent(message).channel).to.equal(undefined);
        }
        const message = createMessage('tns1:VideoSource/MotionAlarm');
        delete message.message.message.source;
        expect(helper.parseEvent(message).channel).to.equal(undefined);
        message.message.message.source = {
            simpleItem: [
                { $: { Name: 'Source', Value: '000' } },
                { $: { Name: 'VideoSourceConfigurationToken', Value: '001' } },
            ],
        };
        expect(helper.parseEvent(message).channel).to.equal(undefined);
    });

    it('does not interpret source metadata as an alarm state', () => {
        const helper = new OnvifHelper(
            {},
            () => undefined,
            () => undefined,
        );
        const message = createMessage('tns1:VideoSource/MotionAlarm');
        delete message.message.message.data;
        message.message.message.source.simpleItem.$.Name = 'VideoSourceConfigurationToken';
        expect(helper.parseEvent(message).state).to.equal(undefined);
    });

    it('rejects missing or unrecognised state values', () => {
        const helper = new OnvifHelper(
            {},
            () => undefined,
            () => undefined,
        );
        for (const value of [undefined, null, '', 'unknown', 2, {}]) {
            const message = createMessage('tns1:VideoSource/MotionAlarm');
            message.message.message.data.simpleItem.$.Value = value;
            expect(helper.parseEvent(message).state).to.equal(undefined);
        }
    });

    it('accepts explicit boolean encodings and IsMotion data', () => {
        const helper = new OnvifHelper(
            {},
            () => undefined,
            () => undefined,
        );
        for (const [value, expected] of [
            [true, true],
            ['true', true],
            [1, true],
            ['1', true],
            [false, false],
            ['false', false],
            [0, false],
            ['0', false],
        ]) {
            const message = createMessage('tns1:RuleEngine/CellMotionDetector/Motion', value);
            message.message.message.data.simpleItem.$.Name = 'IsMotion';
            expect(helper.parseEvent(message).state).to.equal(expected);
        }
    });
});
