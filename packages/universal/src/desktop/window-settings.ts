/**
 * What the desktop's host is told of the app's window (`hostApp`, `desktop/app-host.js`), from its `native.config.ts`. `auwla desktop`
 * hands it over as it opens the app, and an app that people install has it in a file (`desktop-project.ts`).
 */
import type { DesktopWindow, NativeSettings } from '../build/native-config.ts';

export interface WindowSettings extends DesktopWindow {
  /** Shown until the app's `<head>` sets a title of its own. */
  readonly title: string;
  readonly background: string;
  readonly darkBackground: string;
}

export function windowOf({ name, desktop, background, darkBackground }: NativeSettings): WindowSettings {
  return { title: name, ...desktop, background, darkBackground };
}
