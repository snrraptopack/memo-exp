/**
 * `navigator.geolocation` on a phone: where it is, once or as it moves. The phone asks the person the
 * first time.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Geolocation
 */
import { callHost, onHostEvent } from '../../lynx/host/host-calls';

/** A place as the host gives it. What the phone does not know is missing. */
interface HostPosition {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number;
  readonly timestamp: number;
  readonly altitude?: number;
  readonly altitudeAccuracy?: number;
  readonly heading?: number;
  readonly speed?: number;
}

/** The web's `GeolocationPosition`. */
interface Position {
  readonly coords: object;
  readonly timestamp: number;
  toJSON(): object;
}

/** The web's `GeolocationPositionError`. */
interface PositionError {
  /** One of the three below. */
  readonly code: number;
  readonly message: string;
  readonly PERMISSION_DENIED: number;
  readonly POSITION_UNAVAILABLE: number;
  readonly TIMEOUT: number;
}

/** The web's `PositionOptions`. */
export interface Options {
  /** Ask for the exact place, which takes longer and more of the battery. */
  readonly enableHighAccuracy?: boolean;
  /** How old, in milliseconds, a place known already may be. */
  readonly maximumAge?: number;
  /** How long to wait, in milliseconds. */
  readonly timeout?: number;
}

export type Success = (position: Position) => void;
export type Failure = ((error: PositionError) => void) | null;

/** The web's numbers for what went wrong. */
const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;
const TIMEOUT = 3;

export function installGeolocation(navigator: Record<string, unknown>): void {
  /** Who hears of each watch, by its number. */
  const watches = new Map<number, { readonly success: Success; readonly failure: Failure }>();
  let lastWatch = 0;

  onHostEvent('location', (event) => {
    const { watch, position, problem } = event as { readonly watch: number; readonly position?: HostPosition; readonly problem?: string };
    const told = watches.get(watch);
    if (position) {
      told?.success(webPosition(position));
    } else {
      // The watch goes on, as in a browser: places come again once the person turns location on.
      told?.failure?.(positionError(POSITION_UNAVAILABLE, problem ?? ''));
    }
  });

  navigator.geolocation = {
    getCurrentPosition(success: Success, failure: Failure = null, options: Options = {}): void {
      const { maximumAge = 0, timeout = Infinity } = options;
      let settled = false;
      const once = <T>(tell: ((value: T) => void) | null) => (value: T) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          tell?.(value);
        }
      };

      const fail = once(failure);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const startTimer = () => {
        if (Number.isFinite(timeout)) {
          timer = setTimeout(() => fail(positionError(TIMEOUT, 'It took too long.')), timeout);
        }
      };
      // How long the person takes to answer the phone's question does not count.
      callHost('location', 'allow', { precise: isExact(options) })
        .then(startTimer)
        .then(() => callHost('location', 'now', { precise: isExact(options), maximumAge: Math.min(maximumAge, Number.MAX_SAFE_INTEGER) }))
        .then((position) => webPosition(position as HostPosition))
        .then(once(success), (error: unknown) => fail(errorFrom(error)));
    },

    watchPosition(success: Success, failure: Failure = null, options: Options = {}): number {
      const watch = ++lastWatch;
      watches.set(watch, { success, failure });
      callHost('location', 'watch', { watch, precise: isExact(options) }).then(
        // Stopped while the person was still being asked.
        () => { if (!watches.has(watch)) stop(watch); },
        (error: unknown) => { if (watches.delete(watch)) failure?.(errorFrom(error)); },
      );
      return watch;
    },

    clearWatch(watch: number): void {
      if (watches.delete(watch)) {
        stop(watch);
      }
    },
  };
}

/** Whether the app asks for the exact place. Read like this, it does not look like an app that sets it (`about.ts`). */
export function isExact(options: Options): boolean {
  return options.enableHighAccuracy === true;
}

function stop(watch: number): void {
  callHost('location', 'stop', { watch }).catch(() => undefined);
}

function webPosition({ timestamp, ...place }: HostPosition): Position {
  const coords = { altitude: null, altitudeAccuracy: null, heading: null, speed: null, ...place };
  return {
    coords: { ...coords, toJSON: () => coords },
    timestamp,
    toJSON: () => ({ coords, timestamp }),
  };
}

function errorFrom(error: unknown): PositionError {
  const { name, message } = error as DOMException;
  return positionError(name === 'NotAllowedError' ? PERMISSION_DENIED : POSITION_UNAVAILABLE, message);
}

function positionError(code: number, message: string): PositionError {
  return { code, message, PERMISSION_DENIED, POSITION_UNAVAILABLE, TIMEOUT };
}
