"use strict";
/**
 * ONVIF PullPoint event helper for Reolink cameras.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.OnvifHelper = void 0;
const onvif_1 = require("onvif");
class OnvifHelper {
    config;
    eventCallback;
    logCallback;
    errorCallback;
    cam = null;
    constructor(config, eventCallback, logCallback, errorCallback) {
        this.config = config;
        this.eventCallback = eventCallback;
        this.logCallback = logCallback;
        this.errorCallback = errorCallback;
    }
    /** Connect to the camera and start the PullPoint loop. */
    connect() {
        return new Promise((resolve, reject) => {
            const cam = new onvif_1.Cam({
                hostname: this.config.host,
                port: this.config.port,
                username: this.config.username,
                password: this.config.password,
                timeout: 120000,
            }, error => {
                if (this.cam !== cam) {
                    reject(new Error('ONVIF connection was cancelled'));
                    return;
                }
                if (error) {
                    this.cam = null;
                    reject(error);
                    return;
                }
                // The onvif library creates and renews a PullPoint subscription
                // automatically while an event listener is attached.
                cam.on('event', (message) => {
                    try {
                        this.eventCallback(this.parseEvent(message));
                    }
                    catch (err) {
                        this.log('warn', `Could not parse ONVIF event: ${err instanceof Error ? err.message : String(err)}`);
                    }
                });
                cam.on('eventsError', (err) => {
                    this.errorCallback?.(err);
                });
                resolve();
            });
            this.cam = cam;
        });
    }
    /** Stop the event loop and unsubscribe. */
    disconnect() {
        return new Promise(resolve => {
            if (!this.cam) {
                resolve();
                return;
            }
            const cam = this.cam;
            this.cam = null;
            cam.removeAllListeners('event');
            cam.removeAllListeners('eventsError');
            let finished = false;
            let timeout = undefined;
            const finish = () => {
                if (finished) {
                    return;
                }
                finished = true;
                if (timeout) {
                    clearTimeout(timeout);
                }
                resolve();
            };
            timeout = setTimeout(finish, 5000);
            try {
                cam.unsubscribe(finish);
            }
            catch {
                finish();
            }
        });
    }
    /** Convert a firmware-dependent notification into a stable adapter event. */
    parseEvent(message) {
        const topic = this.extractTopic(message);
        const items = this.extractSimpleItems(message);
        const sourceItems = this.extractSimpleItems(message, ['source']);
        const dataItems = this.extractSimpleItems(message, ['data']);
        const attributes = message?.message?.message?.$;
        return {
            topic,
            kind: this.classifyTopic(topic),
            channel: this.readChannel(sourceItems),
            state: this.readState(dataItems),
            items,
            timestamp: attributes?.UtcTime === undefined ? undefined : String(attributes.UtcTime),
            operation: attributes?.PropertyOperation === undefined ? undefined : String(attributes.PropertyOperation),
        };
    }
    classifyTopic(topic) {
        if (/\/(?:motion|motionalarm)$/i.test(topic)) {
            return 'motion';
        }
        if (/\/peopledetect$/i.test(topic)) {
            return 'people';
        }
        if (/\/vehicledetect$/i.test(topic)) {
            return 'vehicle';
        }
        if (/\/dogcatdetect$/i.test(topic)) {
            return 'dogCat';
        }
        if (/\/facedetect$/i.test(topic)) {
            return 'face';
        }
        if (/\/visitor$/i.test(topic)) {
            return 'visitor';
        }
        return 'unknown';
    }
    readState(items) {
        const item = items.find(i => /^(state|ismotion)$/i.test(i.name)) ??
            items.find(i => /^(motion|motionalarm|peopledetect|vehicledetect|dogcatdetect|facedetect|visitor)$/i.test(i.name));
        return item ? this.toBool(item.value) : undefined;
    }
    readChannel(items) {
        const tokens = items.filter(i => /^(source|videosourceconfigurationtoken|videosourcetoken)$/i.test(i.name));
        const channels = tokens.map(item => {
            const value = String(item.value);
            return /^\d+$/.test(value) ? Number(value) : NaN;
        });
        const channel = channels[0];
        return Number.isSafeInteger(channel) && channels.every(value => value === channel) ? channel : undefined;
    }
    extractTopic(message) {
        const topic = message?.topic;
        if (!topic) {
            return '';
        }
        return (typeof topic === 'object' ? (topic._ ?? '') : topic).toString();
    }
    extractSimpleItems(message, containers = ['data', 'source']) {
        const result = [];
        const inner = message?.message?.message;
        if (!inner) {
            return result;
        }
        for (const name of containers) {
            const container = inner[name];
            let simpleItem = container?.simpleItem;
            if (!simpleItem) {
                continue;
            }
            if (!Array.isArray(simpleItem)) {
                simpleItem = [simpleItem];
            }
            for (const item of simpleItem) {
                const attributes = item?.$ ?? item;
                if (attributes?.Name !== undefined) {
                    result.push({ name: String(attributes.Name), value: attributes.Value });
                }
            }
        }
        return result;
    }
    toBool(value) {
        if (value === true || value === 'true' || value === 1 || value === '1') {
            return true;
        }
        if (value === false || value === 'false' || value === 0 || value === '0') {
            return false;
        }
        return undefined;
    }
    log(level, message) {
        this.logCallback(level, message);
    }
}
exports.OnvifHelper = OnvifHelper;
//# sourceMappingURL=onvif-helper.js.map