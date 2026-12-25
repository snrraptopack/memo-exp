/** What code reads of `window` and `document`, on a native page (`src/build/page-members.ts`). */
import { expect, it } from 'bun:test';
import { usesDocument, withPageMembers } from '../src/build/page-members.ts';

/** `code` is left as it is. */
function isKept(code: string, path?: string): void {
  expect(withPageMembers(code, path)).toBe(code);
}

it("points window's and document's few members at the page's own", () => {
  expect(withPageMembers("window.addEventListener('online', f); if (document.visibilityState === 'hidden') window.matchMedia?.(q);"))
    .toBe("globalThis.addEventListener('online', f); if (globalThis.__auwlaDocument.visibilityState === 'hidden') globalThis.matchMedia?.(q);");

  // Any member of the window is one of the global object, as in a browser.
  expect(withPageMembers('window.setInterval(f, 90); window.location.href;')).toBe('globalThis.setInterval(f, 90); globalThis.location.href;');
  expect(withPageMembers("window['scrollTo'](0, 0); const { innerWidth } = window; window?.close();"))
    .toBe("globalThis['scrollTo'](0, 0); const { innerWidth } = globalThis; globalThis?.close();");

  expect(withPageMembers("document.body.append(document.createElement('a'));"))
    .toBe("globalThis.__auwlaDocument.body.append(globalThis.__auwlaDocument.createElement('a'));");
  expect(withPageMembers("document.cookie = 'theme=dark';")).toBe("globalThis.__auwlaDocument.cookie = 'theme=dark';");
});

it('leaves how code tells that there is no DOM, what a native page lacks, and what only looks like it', () => {
  isKept("typeof document === 'undefined' ? app.window.navigator : document.images, $window.navigator");
  isKept('const text = "window.navigator"; // document.cookie');
  isKept('let page: typeof window.location;');
  expect(withPageMembers('if (window === top) window.navigator;')).toBe('if (window === top) globalThis.navigator;');
});

it("leaves a module's own variable, and only where it is that", () => {
  isKept('function listen(document) { document.addEventListener(type, f); }');
  isKept("import { window } from './frame'; window.open();");
  expect(withPageMembers('function listen(document) { document.hidden; } document.hidden;'))
    .toBe('function listen(document) { document.hidden; } globalThis.__auwlaDocument.hidden;');
  // One that is given to something is no variable of its own.
  expect(withPageMembers('watch(window, f); window.location.href;')).toBe('watch(window, f); globalThis.location.href;');
});

it("knows the compiler's own ways to say the same", () => {
  // A call that hands the app's data to a browser's function, as in an app with any package.
  expect(withPageMembers('_MD.callHanded(_MD.methodOf(window, "prompt"), [link], [0]); new URL(path, window.location.origin);'))
    .toBe('_MD.callHanded(_MD.methodOf(globalThis, "prompt"), [link], [0]); new URL(path, globalThis.location.origin);');
  expect(withPageMembers('_MD.methodOf(document, "querySelector"); _MD.methodOf(document, "write");'))
    .toBe('_MD.methodOf(globalThis.__auwlaDocument, "querySelector"); _MD.methodOf(document, "write");');
  // A global that the app writes to.
  expect(withPageMembers('_MD.trackGlobal("document", document).cookie;')).toBe('_MD.trackGlobal("document", globalThis.__auwlaDocument).cookie;');
});

it('reads each file as what it is', () => {
  expect(withPageMembers('const size = <number>window.innerWidth;', 'size.ts')).toBe('const size = <number>globalThis.innerWidth;');
  expect(withPageMembers('const at = <b>{window.innerWidth}</b>;', 'At.jsx')).toBe('const at = <b>{globalThis.innerWidth}</b>;');
});

it('finds a use of document however the compiler has it', () => {
  const uses = usesDocument('cookie', 'querySelector');
  for (const code of ['document.cookie', 'document?.querySelector(a)', '_MD.trackGlobal("document", document).cookie', '_MD.methodOf(document, "querySelector")']) {
    expect([code, uses.test(code)]).toEqual([code, true]);
  }
  for (const code of ['document.title', 'mydocument.cookie', 'document.cookies', 'f("document", "cookie")']) {
    expect([code, uses.test(code)]).toEqual([code, false]);
  }
});
