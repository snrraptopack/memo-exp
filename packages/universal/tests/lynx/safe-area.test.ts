/** The sizes of the screen's edges, which the page gives to an app's styles as variables (`lynx/layout/safe-area.ts`). */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { titleBarAsVariables } from '../../src/css/css-insets';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';
import { pageStyle, setOfWindow, setSafeArea, withSafeAreaVariables } from '../../lynx/layout/safe-area';
import { setStyleNotes } from '../../lynx/styles/style-notes';

/** What the page's own style says. */
let shown = '';

const page = {} as Parameters<typeof setSafeArea>[0];

beforeEach(() => {
  stubGlobal('__SetInlineStyles', (_: unknown, style: string) => { shown = style; });
  stubGlobal('SystemInfo', { platform: 'Android' });
});
afterEach(() => {
  setStyleNotes(undefined);
  unstubAllGlobals();
});

it('sets the most of an edge and the length that a style names, again as the phone is turned', () => {
  const css = '.top{padding-top:max(16px,env(safe-area-inset-top))}.side{padding-left:max(12px,env(safe-area-inset-left))}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);

  setSafeArea(page, { top: 28, right: 0, bottom: 20, left: 0 });
  expect(pageStyle()).toContain('--auwla-safe-area-inset-top: 28px;');
  expect(pageStyle()).toContain('--auwla-safe-area-inset-top-least-16: 28px;');
  expect(pageStyle()).toContain('--auwla-safe-area-inset-left-least-12: 12px;');

  setSafeArea(page, { top: 0, right: 0, bottom: 20, left: 28 });
  expect(pageStyle()).toContain('--auwla-safe-area-inset-top-least-16: 16px;');
  expect(pageStyle()).toContain('--auwla-safe-area-inset-left-least-12: 28px;');
});

it("lays the app's background under a desktop's page, and says what a Mac's buttons leave of the title bar", () => {
  setOfWindow(page, '#ffffff', undefined);
  expect(shown).toContain('--aw-ground: #ffffff;');
  expect(shown).not.toContain('titlebar');
  setOfWindow(page, '#111111', { width: 78, height: 28 });
  expect(shown).toContain('--aw-ground: #111111; --aw-titlebar-area-x: 78px; --aw-titlebar-area-y: 0px; --aw-titlebar-area-width: calc(100% - 78px); --aw-titlebar-area-height: 28px;');
  expect(titleBarAsVariables('.bar{padding-left:env(titlebar-area-x, 12px);width:env( titlebar-area-width )}'))
    .toBe('.bar{padding-left:var(--aw-titlebar-area-x, 12px);width:var(--aw-titlebar-area-width )}');
});

it("does so for an element's own style, once one asks for it", () => {
  setSafeArea(page, { top: 28, right: 0, bottom: 20, left: 0 });
  expect(pageStyle()).not.toContain('bottom-least-9_5');
  expect(withSafeAreaVariables('bottom: max(env(safe-area-inset-bottom), 9.5px); top: env(safe-area-inset-top)'))
    .toBe('bottom: var(--auwla-safe-area-inset-bottom-least-9_5, 9.5px); top: var(--auwla-safe-area-inset-top, 0px)');
  expect(pageStyle()).toContain('--auwla-safe-area-inset-bottom-least-9_5: 20px;');
  expect(withSafeAreaVariables('color: red')).toBe('color: red');
});
