/**
 * What a native page has of the browser's `document` for its elements: `document.documentElement`, for an app that
 * keeps its theme on `<html>`, `document.querySelector` and `document.createElement`. Whether the app is in front is there too
 * (`web-platform/device.ts`).
 *
 * `document` itself stays undefined, as code asks for it to know whether there is a DOM. The build has each of the
 * names here read from the page's own object (`src/build/page-members.ts`).
 */
import { redrawWithin } from '../../elements/svg/redraw';
import { attachedPage, nativePage, onPage } from './attached-page';
import { ClassList, datasetOf, type WithAttributes } from './element-members';
import { flushPage, pageChanged } from './flush';
import { NativeStyle } from './native-style';
import { NativeNode } from './native-tree';
import { setOwnPageStyle } from '../layout/safe-area';
import { renewInheritedOnPage } from '../styles/inherited';
import { reachOfInherited, schemeOfPage, selectedAttributes, setPageClasses, tellsThoseWithin } from '../styles/style-notes';

/**
 * `<html>`. The styles for `:root`, `html` and `body` are the Lynx page's, so what is set here goes on the page: its
 * classes, the attributes that some style selects by (`:root[data-theme='dark']`), and its variables.
 *
 * It is there before the page is, as an app's modules may set a theme while they load.
 */
class DocumentElement implements WithAttributes {
  readonly localName = 'html';
  readonly tagName = 'HTML';
  private readonly attributes = new Map<string, string>();
  readonly style = new NativeStyle('', (text) => {
    setOwnPageStyle(attachedPage()?.element, text);
    pageChanged();
  });
  readonly dataset = datasetOf(this);
  private shownClasses: readonly string[] = [];

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    this.changed(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    this.changed(name);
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

  private changed(name: string): void {
    if (name === 'style') {
      this.style.cssText = this.getAttribute('style') ?? '';
    } else {
      this.show();
    }
  }

  /** Put its classes on the page, once there is one. */
  show(): void {
    const page = attachedPage();
    if (page?.element === undefined) {
      return;
    }
    const forAttributes = selectedAttributes()
      .filter(({ name, value }) => this.hasAttribute(name) && (value === null || this.getAttribute(name) === value))
      .map(({ className }) => className);
    const before = this.shownClasses.join(' ');
    this.shownClasses = [...this.classList, ...forAttributes];
    const now = this.shownClasses.join(' ');
    setPageClasses(this.shownClasses);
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

  /** Tell the page whether it is light or dark, if the app has a look of its own and does not just follow the phone. */
  tellScheme(): void {
    const system = darkPhone().matches ? 'dark' : 'light';
    const scheme = schemeOfPage(this.shownClasses, system);
    onScheme(scheme === system ? undefined : scheme);
  }
}

/** The part of `matchMedia`'s answer used here. */
interface MediaList extends EventTarget {
  readonly matches: boolean;
}

/** `matchMedia('(prefers-color-scheme: dark)')`, which `web-platform` installs before the app runs. */
function darkPhone(): MediaList {
  return (globalThis as unknown as { matchMedia(query: string): MediaList }).matchMedia('(prefers-color-scheme: dark)');
}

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

const documentElement = new DocumentElement();

/** Add the names above to the page's own `document`. */
function install(): void {
  onPage(() => documentElement.show());
  const all = (selector: string) => attachedPage()?.querySelectorAll(selector) ?? [];
  const pageDocument = (globalThis as unknown as { __auwlaDocument: object }).__auwlaDocument;
  Object.assign(pageDocument, {
    documentElement,
    querySelectorAll: all,
    querySelector: (selector: string) => all(selector)[0] ?? null,
    getElementById: (id: string) => all(`[id="${id}"]`)[0] ?? null,
    // For what code makes by hand and mostly never shows: the link of a download, a canvas to draw a picture on.
    createElement(tag: string) {
      const node = NativeNode.element(String(tag).toLowerCase(), nativePage().pageId);
      node.picture?.loading.madeInCode();
      return node;
    },
  });
  // Where such code puts its link before it presses it.
  Object.defineProperty(pageDocument, 'body', { configurable: true, get: () => attachedPage() ?? null });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
