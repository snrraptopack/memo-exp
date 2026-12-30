/**
 * The desktop side of a plugin (`apis/plugins/app.ts`): `desktop/Torch.ts` for `hostPlugin('torch')`.
 *
 *     import { Plugin } from '@auwla/universal/desktop';
 *
 *     export class Torch extends Plugin {
 *       static fromPage = ['set'];
 *
 *       set(on: boolean) { … }
 *     }
 *
 * It runs beside the window, in Node, and not in the page. Its methods run one after another, and may return a promise.
 */

/** Where the app puts its way to the page. By a symbol, as the plugin's file is bundled with this one in it. */
const SEND = Symbol.for('auwla.plugin.send');

export abstract class Plugin {
  /** The methods the page may call. It can call no other. */
  static readonly fromPage: readonly string[] = [];

  /** Whether this PC can do it, for `isHere` in the page. The app waits for it as it starts. */
  isHere(): boolean {
    return true;
  }

  /** The page's first listener for `event` has come. */
  onListening(_event: string): void {}

  /** The page's last listener for `event` has gone. */
  onStoppedListening(_event: string): void {}

  /** The app's window was closed. */
  onDestroy(): void {}

  /** Tell the page's listeners for `event`. `value` is plain data. */
  protected emit(event: string, value: unknown): void {
    (this as unknown as Record<symbol, ((event: string, value: unknown) => void) | undefined>)[SEND]?.(event, value);
  }
}
