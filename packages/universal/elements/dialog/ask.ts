/**
 * `confirm()` and `alert()` on a native page: a question over the page, with its answers.
 *
 * In a browser they stop all code until the person has answered. Nothing can stop here: the code runs on the thread
 * that draws, and the question would never show. So the build has each call waited for instead, `await` before it
 * (`src/language/waited-calls.ts`), and these give a promise. An app that calls neither has none of this in its bundle.
 */
import './ask.css';
import { nativePage } from '../../lynx/tree/attached-page';
import { pageChanged } from '../../lynx/tree/flush';
import { onPress, openLayer } from './layer';

/** Show `message` with these answers, each with what it gives. Closing it otherwise gives `closed`. */
function ask<T>(message: unknown, answers: readonly { readonly label: string; readonly gives: T }[], closed: T): Promise<T> {
  const { element: page, pageId } = nativePage();
  const box = __CreateView(pageId);
  __SetClasses(box, 'aw-ask');
  __AppendElement(box, textWith(pageId, 'aw-ask-words', String(message ?? '')));
  const row = __CreateView(pageId);
  __SetClasses(row, 'aw-ask-answers');
  __AppendElement(box, row);

  return new Promise((resolve) => {
    let answer = closed;
    const layer = openLayer({ page, pageId, classes: 'aw-ask-layer', content: box, closed: () => resolve(answer) });
    for (const { label, gives } of answers) {
      const button = __CreateView(pageId);
      __SetClasses(button, 'aw-ask-answer');
      __SetAttribute(button, 'accessibility-element', true);
      __SetAttribute(button, 'accessibility-label', label);
      __AppendElement(button, textWith(pageId, 'aw-ask-label', label));
      onPress(button, () => {
        answer = gives;
        layer.close();
      });
      __AppendElement(row, button);
    }
    // Not at once: this runs inside the handler that asks, whose own changes come first (`flush.ts`).
    pageChanged();
  });
}

function textWith(pageId: number, classes: string, words: string) {
  const text = __CreateText(pageId);
  __SetClasses(text, classes);
  __AppendElement(text, __CreateRawText(words));
  return text;
}

/** Have what the build calls in place of `confirm()` and `alert()`. */
function install(): void {
  Object.assign(globalThis, {
    __auwlaConfirm: (message?: unknown) => ask(message, [{ label: 'Cancel', gives: false }, { label: 'OK', gives: true }], false),
    __auwlaAlert: (message?: unknown) => ask(message, [{ label: 'OK', gives: undefined }], undefined),
  });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
