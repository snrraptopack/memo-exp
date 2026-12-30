/**
 * `whileHidden` of `navigator.geolocation.watchPosition()`: go on hearing where the phone is while its screen is off or another app is
 * in front. A browser knows no such option, and stops there.
 *
 *     navigator.geolocation.watchPosition(tellAma, null, { whileHidden: 'Ama can see where you are.' });
 *
 * The text is what the phone shows the person as long as it goes on. Android gives a hidden app the place only while it shows one.
 */
import { callHost } from '../../lynx/host/host-calls';
import { isExact, type Failure, type Options, type Success } from '../location/page';

/** What `installGeolocation` put there before. */
interface Watching {
  watchPosition(success: Success, failure?: Failure, options?: Options & { readonly whileHidden?: string }): number;
  clearWatch(watch: number): void;
}

export function installHiddenLocation(navigator: Record<string, unknown>): void {
  const geolocation = navigator.geolocation as Watching;
  const { watchPosition, clearWatch } = geolocation;
  /** The watches that go on while the app is hidden, by their numbers. */
  const kept = new Set<number>();

  geolocation.watchPosition = (success, failure = null, options = {}) => {
    const watch = watchPosition(success, failure, options);
    const text = options.whileHidden;
    if (text) {
      kept.add(watch);
      // Android starts it only for an app that may know the place. `allow` waits for the answer to the question `watchPosition` asks.
      callHost('location', 'allow', { precise: isExact(options) }).then(
        () => (kept.has(watch) ? keep(watch, String(text)) : undefined),
        // The person said no, which `failure` hears.
        () => { kept.delete(watch); },
      );
    }
    return watch;
  };

  geolocation.clearWatch = (watch) => {
    clearWatch(watch);
    if (kept.delete(watch)) {
      callHost('location-hidden', 'end', { watch }).catch(() => undefined);
    }
  };
}

function keep(watch: number, text: string): Promise<unknown> {
  return callHost('location-hidden', 'keep', { watch, text }).catch((error: unknown) => {
    console.warn(`auwla: watchPosition stops while the app is hidden, whatever its \`whileHidden\` says. ${(error as Error).message}\n`
      + 'Fix: call it while the app is in front, such as when a button is pressed.');
  });
}
