/**
 * The page head on a desktop window: its title, and its menu bar.
 *
 * Lynx has no document head, so the application runtime gets a head target instead
 * (`setHeadTarget`, `runtime/src/head.ts`). The runtime works out the winning tags as it does in
 * a browser: the deepest component's `<title>` wins, and it follows what it reads. It also gives
 * the target the blocks' window menus (`<Menu>` and `<MenuItem>`), combined by label.
 *
 * A window has a title and a menu bar, and nothing like meta or link tags, so this target takes
 * those two and passes each on when it changes:
 *
 * - the title, or `null` once no `<head>` sets one, when the host shows its own default;
 * - the menus, or an empty list once no `<head>` has one, when the host shows its own default.
 */
import type { HeadMenu, HeadTarget } from '@auwla/runtime/client';

export interface WindowHead {
  /** The title the app's `<head>` sets, or `null` once none does. */
  onTitle(title: string | null): void;
  /** The app's window menus, or an empty list once none is left. */
  onMenus(menus: readonly HeadMenu[]): void;
}

export function windowHead(window: WindowHead): HeadTarget {
  // The window opens with its default title and menus, so an app without a <head> sends nothing.
  let shownTitle: string | null = null;
  let shownMenus = '[]';

  return {
    show(tags) {
      const title = tags.find((tag) => tag.tag === 'title')?.text ?? null;
      if (title === shownTitle) {
        return;
      }

      shownTitle = title;
      window.onTitle(title);
    },

    showMenus(menus) {
      // The menus are worked out again after every change in any <head>, such as the title's
      // count. Comparing their text sends only the changes the menu bar shows.
      const text = JSON.stringify(menus);
      if (text === shownMenus) {
        return;
      }

      shownMenus = text;
      window.onMenus(menus);
    },
  };
}
