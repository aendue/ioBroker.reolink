/**
 * ONVIF PullPoint event helper for Reolink cameras.
 */

import { Cam, type OnvifNotificationMessage } from 'onvif';

export interface OnvifConfig {
    /** Camera host or IP (without protocol) */
    host: string;
    /** ONVIF port (Reolink default: 8000) */
    port: number;
    username: string;
    password: string;
}

export type OnvifLogLevel = 'info' | 'warn' | 'error' | 'debug';

export type OnvifEventKind = 'motion' | 'people' | 'vehicle' | 'dogCat' | 'face' | 'visitor' | 'unknown';

/** A flattened ONVIF SimpleItem (`<tt:SimpleItem Name=".." Value=".."/>`) */
export interface OnvifSimpleItem {
    name: string;
    value: unknown;
}

export interface ParsedOnvifEvent {
    topic: string;
    kind: OnvifEventKind;
    channel: number | undefined;
    state: boolean | undefined;
    items: OnvifSimpleItem[];
    timestamp: string | undefined;
    operation: string | undefined;
}

export class OnvifHelper {
    private cam: Cam | null = null;

    constructor(
        private readonly config: OnvifConfig,
        private readonly eventCallback: (event: ParsedOnvifEvent) => void,
        private readonly logCallback: (level: OnvifLogLevel, message: string) => void,
        private readonly errorCallback?: (error: Error) => void,
    ) {}

    /** Connect to the camera and start the PullPoint loop. */
    public connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            const cam = new Cam(
                {
                    hostname: this.config.host,
                    port: this.config.port,
                    username: this.config.username,
                    password: this.config.password,
                    timeout: 120000,
                },
                error => {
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
                    cam.on('event', (message: OnvifNotificationMessage) => {
                        try {
                            this.eventCallback(this.parseEvent(message));
                        } catch (err) {
                            this.log(
                                'warn',
                                `Could not parse ONVIF event: ${err instanceof Error ? err.message : String(err)}`,
                            );
                        }
                    });
                    cam.on('eventsError', (err: Error) => {
                        this.errorCallback?.(err);
                    });

                    resolve();
                },
            );
            this.cam = cam;
        });
    }

    /** Stop the event loop and unsubscribe. */
    public disconnect(): Promise<void> {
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
            let timeout: NodeJS.Timeout | undefined = undefined;
            const finish = (): void => {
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
            } catch {
                finish();
            }
        });
    }

    /** Convert a firmware-dependent notification into a stable adapter event. */
    private parseEvent(message: OnvifNotificationMessage): ParsedOnvifEvent {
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

    private classifyTopic(topic: string): OnvifEventKind {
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

    private readState(items: OnvifSimpleItem[]): boolean | undefined {
        const item =
            items.find(i => /^(state|ismotion)$/i.test(i.name)) ??
            items.find(i =>
                /^(motion|motionalarm|peopledetect|vehicledetect|dogcatdetect|facedetect|visitor)$/i.test(i.name),
            );
        return item ? this.toBool(item.value) : undefined;
    }

    private readChannel(items: OnvifSimpleItem[]): number | undefined {
        const tokens = items.filter(i => /^(source|videosourceconfigurationtoken|videosourcetoken)$/i.test(i.name));
        const channels = tokens.map(item => {
            const value = String(item.value);
            return /^\d+$/.test(value) ? Number(value) : NaN;
        });
        const channel = channels[0];
        return Number.isSafeInteger(channel) && channels.every(value => value === channel) ? channel : undefined;
    }

    private extractTopic(message: OnvifNotificationMessage): string {
        const topic = message?.topic;
        if (!topic) {
            return '';
        }
        return (typeof topic === 'object' ? (topic._ ?? '') : topic).toString();
    }

    private extractSimpleItems(
        message: OnvifNotificationMessage,
        containers: ('data' | 'source')[] = ['data', 'source'],
    ): OnvifSimpleItem[] {
        const result: OnvifSimpleItem[] = [];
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

    private toBool(value: unknown): boolean | undefined {
        if (value === true || value === 'true' || value === 1 || value === '1') {
            return true;
        }
        if (value === false || value === 'false' || value === 0 || value === '0') {
            return false;
        }
        return undefined;
    }

    private log(level: OnvifLogLevel, message: string): void {
        this.logCallback(level, message);
    }
}
