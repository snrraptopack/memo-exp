/**
 * `document.documentElement`, which is `<html>`: an app keeps its theme on it, and a library asks it how large the window is.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { redrawWithin } from '../../elements/svg/redraw';
import { attachedPage } from '../tree/attached-page';
import { boxAt, ClassList, datasetOf, type Box, type WithAttributes } from '../tree/element-members';
import { flushPage, pageChanged } from '../tree/flush';
import { NativeStyle, styleByName, variablesIn } from '../tree/native-style';
import { treeChanges, type NativeNode } from '../tree/native-tree';
import { pageScrollHeight } from '../layout/page-scroll';
import { setOwnPageStyle } from '../layout/safe-area';
import { renewInheritedOnPage } from '../styles/inherited';
import { liveStyles } from '../styles/live-hook';
import { onPageHas } from '../styles/has';
import { askedMedias, attributeFits, reachOfInherited, schemeOfPage, selectedAttributes, setPageClasses, setPageVariables, tellsThoseWithin, withStates } from '../styles/style-notes';
import { windowSize } from './device';
import { pageDocument } from './document';
import { matchMedia } from './match-media';

/**
 * `<html>`. The styles for `:root`, `html` and `body` are the Lynx page's, so what is set here goes on the page: its
 * classes, the attributes that some style selects by (`:root[data-theme='dark']`), and its variables.
 *
 * It is there before the page is, as an app's modules may set a theme while they load.
 */
class HtmlElement implements WithAttributes {
  readonly nodeType = 1;
  readonly localName = 'html';
  readonly tagName = 'HTML';
  readonly nodeName = 'HTML';
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  readonly parentNode = pageDocument;
  readonly parentElement = null;
  readonly ownerDocument = pageDocument;
  readonly isConnected = true;
  private readonly attributes = new Map<string, string>();
  readonly style = styleByName(new NativeStyle('', (text) => {
    setOwnPageStyle(attachedPage()?.element, text);
    setPageVariables(variablesIn(text));
    liveStyles?.renew();
    pageChanged();
  }));
  readonly dataset = datasetOf(this);
  private shownClasses: readonly string[] = [];
  /** The classes for what is in the page: `body:has(.menu)`. */
  hasClasses: readonly string[] = [];

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    const old = this.getAttribute(name);
    this.attributes.set(name, String(value));
    this.changed(name);
    treeChanges?.attribute(this, name, old);
  }

  removeAttribute(name: string): void {
    const old = this.getAttribute(name);
    this.attributes.delete(name);
    this.changed(name);
    if (old !== null) {
      treeChanges?.attribute(this, name, old);
    }
  }

  toggleAttribute(name: string, on = !this.hasAttribute(name)): boolean {
    if (on) {
      this.setAttribute(name, this.getAttribute(name) ?? '');
    } else {
      this.removeAttribute(name);
    }
    return on;
  }

  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(classes: string) {
    this.setAttribute('class', classes);
  }

  readonly classList = new ClassList(this);

  /** What stands for the page in Lynx: its styles are the ones of `:root`. */
  get element(): ElementRef | undefined {
    return attachedPage()?.element;
  }

  /** The window's size, without what is scrolled out of it. */
  get clientWidth(): number {
    return windowSize().width;
  }

  get clientHeight(): number {
    return windowSize().height;
  }

  get offsetWidth(): number {
    return windowSize().width;
  }

  get offsetHeight(): number {
    return windowSize().height;
  }

  /** How far the page itself is scrolled (`layout/page-scroll.ts`). */
  get scrollTop(): number {
    return (globalThis as { readonly scrollY?: number }).scrollY ?? 0;
  }

  set scrollTop(top: number) {
    (globalThis as { scrollTo?: (across: number, down: number) => void }).scrollTo?.(0, top);
  }

  readonly scrollLeft = 0;

  /** The height of the page with what is scrolled out of the window. */
  get scrollHeight(): number {
    return pageScrollHeight();
  }

  get scrollWidth(): number {
    return windowSize().width;
  }

  scrollTo(...to: unknown[]): void {
    (globalThis as { scrollTo?: (...to: unknown[]) => void }).scrollTo?.(...to);
  }

  scroll(...to: unknown[]): void {
    this.scrollTo(...to);
  }

  scrollBy(...by: unknown[]): void {
    (globalThis as { scrollBy?: (...by: unknown[]) => void }).scrollBy?.(...by);
  }

  getBoundingClientRect(): Box {
    return boxAt({ left: 0, top: -this.scrollTop, ...windowSize() });
  }

  contains(node: { readonly isConnected?: boolean } | null): boolean {
    return node?.isConnected === true;
  }

  matches(selector: string): boolean {
    return /^(?::root|html)$/i.test(selector.trim());
  }

  addEventListener(...listener: Parameters<typeof pageDocument.addEventListener>): void {
    pageDocument.addEventListener(...listener);
  }

  removeEventListener(...listener: Parameters<typeof pageDocument.removeEventListener>): void {
    pageDocument.removeEventListener(...listener);
  }

  private changed(name: string): void {
    if (name === 'style') {
      this.style.cssText = this.getAttribute('style') ?? '';
    } else if (this.classesNow() !== this.shownClasses.join(' ')) {
      // Mostly no style asks for it, as with the mark that the router puts here while a page loads.
      this.show();
    }
  }

  /** What stands for `<html>` as it is: its classes, and one for each attribute and query that some style asks for. */
  private classesNow(): string {
    const forAttributes = selectedAttributes()
      .filter((asked) => attributeFits(asked, this.getAttribute(asked.name)))
      .map(({ className }) => className);
    // Of a page without any, too: `:root:not([data-theme="light"])`.
    const forMedias = askedMedias().filter(({ query }) => this.asks(query).matches).map(({ className }) => className);
    return withStates([...this.classList, ...forAttributes, ...forMedias, ...this.hasClasses].join(' '), true);
  }

  /** Put its classes on the page, once there is one, and tell all in it that goes by them. */
  show(): void {
    const page = attachedPage();
    if (page?.element === undefined) {
      return;
    }
    const before = this.shownClasses.join(' ');
    const now = this.classesNow();
    this.shownClasses = now === '' ? [] : now.split(' ');
    setPageClasses(this.shownClasses);
    liveStyles?.renew();
    __SetClasses(page.element, now);
    if (reachOfInherited(before, now) === 'all in it') {
      renewInheritedOnPage(page.element);
    }
    if (tellsThoseWithin(before, now)) {
      page.tellThoseWithin();
    }
    redrawWithin(page);
    this.tellScheme();
    pageChanged();
  }

  /** A query of the app's styles, which is heard of from now on. */
  private asks(query: string): ReturnType<typeof matchMedia> {
    const list = matchMedia(query);
    if (!asked.has(list)) {
      asked.add(list);
      list.addEventListener('change', () => this.show());
    }
    return list;
  }

  /** Tell the page whether it is light or dark, if the app has a look of its own and does not just follow the phone. */
  tellScheme(): void {
    const system = darkPhone().matches ? 'dark' : 'light';
    const scheme = schemeOfPage(this.shownClasses, system);
    onScheme(scheme === system ? undefined : scheme);
  }
}

/** The queries that `<html>` hears of. */
const asked = new WeakSet<object>();

const darkPhone = () => matchMedia('(prefers-color-scheme: dark)');

let onScheme: (scheme: 'dark' | 'light' | undefined) => void = () => {};

/** Have `listener` told of the page's own look: `undefined` while it is the phone's. */
export function watchScheme(listener: typeof onScheme): void {
  onScheme = listener;
  darkPhone().addEventListener('change', () => {
    documentElement.tellScheme();
    const page = attachedPage();
    if (page !== undefined) {
      redrawWithin(page);
    }
    flushPage();
  });
}

export const documentElement = new HtmlElement();

onPageHas((classes) => {
  documentElement.hasClasses = classes === '' ? [] : classes.split(' ');
  documentElement.show();
});

/** The node of an element that an app names. For `<html>` that is the page's, and there is none before the page is there. */
export function nodeOf(element: NativeNode | HtmlElement): NativeNode | undefined {
  return element === documentElement ? attachedPage() : element as NativeNode;
}
