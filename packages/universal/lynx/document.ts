/**
 * What a native page has of the browser's `document` for its elements: `document.documentElement`, for an app that
 * keeps its theme on `<html>`, and `document.querySelector`. Whether the app is in front is there too
 * (`web-platform/device.ts`).
 *
 * `document` itself stays undefined, as code asks for it to know whether there is a DOM. The build has each of the
 * names here read from the page's own object (`PAGE_MEMBERS` in `src/native-build.ts`).
 */
import { attachedPage, onPage } from './attached-page';
import { flushPage } from './flush';
import { NativeStyle } from './native-tree';
import { setOwnPageStyle } from './safe-area';
import { schemeOfPage, selectedAttributes, setPageClasses, tellsThoseWithin } from './style-notes';

/** An attribute's name for a key of `dataset`: `chatId` is `data-chat-id`. */
function dataAttribute(key: string): string {
  return `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** The part of an element `dataset` is made of. */
interface WithAttributes {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** `element.dataset`: its `data-` attributes as an object's members. */
function datasetOf(element: WithAttributes): Record<string, string | undefined> {
  return new Proxy({}, {
    get: (_target, key) => (typeof key === 'string' ? element.getAttribute(dataAttribute(key)) ?? undefined : undefined),
    has: (_target, key) => typeof key === 'string' && element.hasAttribute(dataAttribute(key)),
    set: (_target, key, value) => {
      element.setAttribute(dataAttribute(String(key)), String(value));
      return true;
    },
    deleteProperty: (_target, key) => {
      element.removeAttribute(dataAttribute(String(key)));
      return true;
    },
  });
}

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
    this.showSoon();
  });
  readonly dataset = datasetOf(this);
  private showing = false;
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

  readonly classList = {
    contains: (name: string) => this.classes().includes(name),
    add: (...names: string[]) => {
      this.className = [...new Set([...this.classes(), ...names])].join(' ');
    },
    remove: (...names: string[]) => {
      this.className = this.classes().filter((name) => !names.includes(name)).join(' ');
    },
    toggle: (name: string, on = !this.classes().includes(name)) => {
      if (on) {
        this.classList.add(name);
      } else {
        this.classList.remove(name);
      }
      return on;
    },
  };

  private classes(): string[] {
    return this.className.split(/\s+/).filter((name) => name !== '');
  }

  private changed(name: string): void {
    if (name === 'style') {
      this.style.cssText = this.getAttribute('style') ?? '';
    } else {
      this.show();
    }
  }

  /** Put its classes on the page, once there is one. */
  show(): void {
    const page = attachedPage()?.element;
    if (page === undefined) {
      return;
    }
    const forAttributes = selectedAttributes()
      .filter(({ name, value }) => this.hasAttribute(name) && (value === null || this.getAttribute(name) === value))
      .map(({ className }) => className);
    const before = this.shownClasses.join(' ');
    this.shownClasses = [...this.classes(), ...forAttributes];
    const now = this.shownClasses.join(' ');
    setPageClasses(this.shownClasses);
    __SetClasses(page, now);
    if (tellsThoseWithin(before, now)) {
      attachedPage()?.tellThoseWithin();
    }
    attachedPage()?.redrawDrawings();
    this.tellScheme();
    this.showSoon();
  }

  /** Tell the page whether it is light or dark, if the app has a look of its own and does not just follow the phone. */
  tellScheme(): void {
    const system = darkPhone().matches ? 'dark' : 'light';
    const scheme = schemeOfPage(this.shownClasses, system);
    onScheme(scheme === system ? undefined : scheme);
  }

  /** An app may set it outside any of its handlers, where no flush follows by itself. */
  private showSoon(): void {
    if (!this.showing && attachedPage() !== undefined) {
      this.showing = true;
      setTimeout(() => {
        this.showing = false;
        flushPage();
      }, 0);
    }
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
    attachedPage()?.redrawDrawings();
    flushPage();
  });
}

const documentElement = new DocumentElement();

/** Add the names above to the page's own `document`. */
function install(): void {
  onPage(() => documentElement.show());
  const all = (selector: string) => attachedPage()?.querySelectorAll(selector) ?? [];
  Object.assign((globalThis as unknown as { __auwlaDocument: object }).__auwlaDocument, {
    documentElement,
    querySelectorAll: all,
    querySelector: (selector: string) => all(selector)[0] ?? null,
    getElementById: (id: string) => all(`[id="${id}"]`)[0] ?? null,
  });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
