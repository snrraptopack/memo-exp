/**
 * `navigator.getBattery` on a phone: how full it is, whether it charges, and an event when either changes.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Battery_Status_API
 */
import { callHost, onHostEvent } from '../../lynx/host/host-calls';

/** As the host has it. */
interface BatteryState {
  /** From 0 to 1. */
  readonly level: number;
  readonly charging: boolean;
  /** How many seconds until it is full. Below zero when the phone does not know. */
  readonly untilFull: number;
}

export function installBattery(navigator: Record<string, unknown>): void {
  let now: BatteryState = { level: 1, charging: true, untilFull: 0 };

  class BatteryManager extends EventTarget {
    onlevelchange: ((event: Event) => unknown) | null = null;
    onchargingchange: ((event: Event) => unknown) | null = null;
    onchargingtimechange: ((event: Event) => unknown) | null = null;
    ondischargingtimechange: ((event: Event) => unknown) | null = null;

    get level(): number {
      return now.level;
    }

    get charging(): boolean {
      return now.charging;
    }

    get chargingTime(): number {
      return now.charging && now.untilFull >= 0 ? now.untilFull : Infinity;
    }

    /** Android tells no app how long it lasts, and `Infinity` is how the web says so. */
    get dischargingTime(): number {
      return Infinity;
    }
  }

  let battery: BatteryManager | undefined;
  let asked: Promise<BatteryManager> | undefined;

  onHostEvent('battery', (state) => {
    if (battery === undefined) {
      return;
    }
    const before = { level: battery.level, charging: battery.charging, chargingTime: battery.chargingTime };
    now = state as BatteryState;
    for (const what of ['level', 'charging', 'chargingTime'] as const) {
      if (battery[what] !== before[what]) {
        const type = `${what.toLowerCase() as Lowercase<typeof what>}change` as const;
        const event = new Event(type);
        battery[`on${type}`]?.(event);
        battery.dispatchEvent(event);
      }
    }
  });

  /** The same one each time, as on the web. */
  navigator.getBattery = (): Promise<BatteryManager> => {
    asked ??= callHost('battery', 'follow').then((state) => {
      now = state as BatteryState;
      battery = new BatteryManager();
      return battery;
    }).catch((error: unknown) => {
      asked = undefined;
      throw error;
    });
    return asked;
  };
}
