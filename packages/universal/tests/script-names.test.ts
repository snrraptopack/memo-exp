/** Whether an app's code uses a part of `document` (`src/build/script-names.ts`). */
import { expect, it } from 'bun:test';
import { usesDocument } from '../src/build/script-names.ts';

it('finds a use of document however the compiler has it', () => {
  const uses = usesDocument('cookie', 'querySelector');
  for (const code of ['document.cookie', 'document?.querySelector(a)', '_MD.trackGlobal("document", document).cookie', '_MD.methodOf(document, "querySelector")']) {
    expect([code, uses.test(code)]).toEqual([code, true]);
  }
  for (const code of ['document.title', 'mydocument.cookie', 'document.cookies', 'f("document", "cookie")']) {
    expect([code, uses.test(code)]).toEqual([code, false]);
  }
});
