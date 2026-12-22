/**
 * The page head on a desktop window: its title, and its menu bar.
 *
 * Lynx has no document head, so the application runtime gets a head target instead
 * (`setHeadTarget`, `runtime/src/head.ts`). The runtime works out the winning tags as it does in
 * a browser: the deepest component's `<title>` wins, and it follows what it reads. It also gives
 * the target the blocks' window menus (`<Menu>` and `<MenuItem>`), combined by label.
 *
 * Of the tags, a window and a phone's screen have a use for two, so this target takes those and the
 * menus, and passes each on when it changes:
 *
 * - the title, or `null` once no `<head>` sets one, when the host shows its own default;
 * - the theme color, from `<meta name="theme-color">`, or `null` once there is none: a phone colors its
 *   bars with it, as a browser on one does;
 * - the menus, or an empty list once no `<head>` has one, when the host shows its own default.
 */
import type { HeadMenu, HeadTag, HeadTarget } from '@auwla/runtime/client';

export interface WindowHead {
  /** The title the app's `<head>` sets, or `null` once none does. */
  onTitle(title: string | null): void;
  /** The color of the app's surroundings, as `#rrggbb`, or `null` when no `<head>` sets one. */
  onThemeColor(color: string | null): void;
  /** The app's window menus, or an empty list once none is left. */
  onMenus(menus: readonly HeadMenu[]): void;
}

export function windowHead(window: WindowHead): HeadTarget {
  // The window opens with its default title and menus, so an app without a <head> sends nothing.
  let shownTitle: string | null = null;
  // Not known: the phone may still have the color of the app's last run.
  let shownColor: string | null | undefined;
  let shownMenus = '[]';

  return {
    show(tags) {
      const title = tags.find((tag) => tag.tag === 'title')?.text ?? null;
      if (title !== shownTitle) {
        shownTitle = title;
        window.onTitle(title);
      }

      const color = themeColor(tags);
      if (color !== shownColor) {
        shownColor = color;
        window.onThemeColor(color);
      }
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

/** The theme color among the tags. A host takes only `#rrggbb`; `#rgb` is written out, and others are left. */
function themeColor(tags: readonly HeadTag[]): string | null {
  const tag = tags.find(({ key }) => key === 'meta:name:theme-color');
  const content = tag?.attributes.find(([name]) => name === 'content')?.[1].trim() ?? '';
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(content);
  if (short !== null) {
    return `#${short.slice(1).map((digit) => digit + digit).join('')}`;
  }
  return /^#[0-9a-f]{6}$/i.test(content) ? content : null;
}
