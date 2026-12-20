import { createApplicationRuntime, runWithApplicationRuntime, setScheduler } from '@auwla/runtime/client';
import { Counter } from '../.auwla/Counter.__lynx.js';
import { attachCounterRuntime } from './counter-runtime';

export function mountCounter(pageId: number) {
  const runtime = createApplicationRuntime();
  attachCounterRuntime(runtime, pageId);
  const root = runWithApplicationRuntime(runtime, () => {
    // Settle compiled writes before the host flushes the native controls.
    setScheduler((run) => {
      run();
    });

    return Counter('counter', null);
  });

  const [countLabel, doubleLabel, button] = root.children;
  if (countLabel?.kind !== 'element' || countLabel.firstChild?.kind !== 'raw'
    || doubleLabel?.kind !== 'element' || doubleLabel.firstChild?.kind !== 'raw'
    || button?.kind !== 'element' || button.control === undefined) {
    throw new Error('The shared counter did not render the expected labels and control.');
  }

  const count = countLabel.firstChild;
  const double = doubleLabel.firstChild;
  const control = button.control;

  return {
    view: root.element,
    press: control.press,
    textId(): number {
      return __GetElementUniqueID(count.element);
    },
    labels(): string[] {
      return [count.data, double.data];
    },
    dispose(): void {
      control.dispose();
      runtime.dispose();
    },
  };
}
