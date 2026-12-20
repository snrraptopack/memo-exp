/**
 * The page head on a desktop window.
 *
 * Lynx has no document head, so the application runtime gets a head target instead
 * (`setHeadTarget`, `runtime/src/head.ts`). The runtime works out the winning tags as it does in
 * a browser: the deepest component's `<title>` wins, and it follows what it reads. A window has a
 * title and nothing like meta or link tags, so this target takes the title and passes it on when
 * it changes. `null` means no `<head>` sets a title, and the host shows its own default.
 */
import type { HeadTarget } from '@auwla/runtime/client';

export function windowTitle(send: (title: string | null) => void): HeadTarget {
  // The window opens with its default title, so an app without a <head> sends nothing.
  let shown: string | null = null;

  return {
    show(tags) {
      const title = tags.find((tag) => tag.tag === 'title')?.text ?? null;
      if (title === shown) {
        return;
      }

      shown = title;
      send(title);
    },
  };
}
