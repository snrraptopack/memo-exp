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

interface Options {
  /** Ask for the exact place, which takes longer and more of the battery. */
  readonly enableHighAccuracy?: boolean;
  /** How old, in milliseconds, a place known already may be. */
  readonly maximumAge?: number;
  /** How long to wait, in milliseconds. */
  readonly timeout?: number;
}

type Success = (position: Position) => void;
type Failure = ((error: PositionError) => void) | null;

/** The web's numbers for what went wrong. */
const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;
const TIMEOUT = 3;

export function installGeolocation(navigator: Record<string, unknown>): void {
  /** Who gets the places of each watch, by its number. */
  const watches = new Map<number, Success>();
  let lastWatch = 0;

  onHostEvent('location', (event) => {
    const { watch, position } = event as { readonly watch: number; readonly position: HostPosition };
    watches.get(watch)?.(webPosition(position));
  });

  navigator.geolocation = {
    getCurrentPosition(success: Success, failure: Failure = null, options: Options = {}): void {
      const { enableHighAccuracy = false, maximumAge = 0, timeout = Infinity } = options;
      let settled = false;
      const once = <T>(tell: ((value: T) => void) | null) => (value: T) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          tell?.(value);
        }
      };

      const fail = once(failure);
      const timer = Number.isFinite(timeout)
        ? setTimeout(() => fail(positionError(TIMEOUT, 'It took too long.')), timeout)
        : undefined;
      callHost('location', 'now', { precise: enableHighAccuracy, maximumAge: Math.min(maximumAge, Number.MAX_SAFE_INTEGER) })
        .then((position) => webPosition(position as HostPosition))
        .then(once(success), (error: unknown) => fail(errorFrom(error)));
    },

    watchPosition(success: Success, failure: Failure = null, options: Options = {}): number {
      const watch = ++lastWatch;
      watches.set(watch, success);
      callHost('location', 'watch', { watch, precise: options.enableHighAccuracy === true }).then(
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
