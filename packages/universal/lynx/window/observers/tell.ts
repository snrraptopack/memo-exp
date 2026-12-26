/** Telling an app what one of its observers has seen: in the app's own runtime, as an event is, so that what it changes shows. */
import { commit, runWithApplicationRuntime, type ApplicationRuntime } from '@auwla/runtime/client';

export function tellObserver(runtime: ApplicationRuntime | undefined, call: () => void): void {
  if (runtime === undefined) {
    call();
    return;
  }
  runWithApplicationRuntime(runtime, () => {
    call();
    commit();
  });
}
