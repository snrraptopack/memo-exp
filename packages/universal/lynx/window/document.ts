/**
 * `document`: whether the app is in front, what has the focus, its title, its cookies and its events. What it has of the
 * page's elements, such as `querySelector` and `createElement`, is added by `document-elements.ts`.
 */
import { Event } from '../web-platform/events';
import { deviceNow } from './device';
import { isHeardOutside, OutsideTarget, windowEvents, type LeavingEvent } from './outside-events';

/** `node.nodeType` of a document. */
const DOCUMENT = 9;

/** The element that has the focus. */
let focusedElement: unknown = null;

/** Note which element has the focus now (`native-tree.ts`). */
export function setActiveElement(element: unknown): void {
  focusedElement = element;
}

/** Whether something on the page has the focus, which on a phone is a field with the keyboard open. */
export function isTyping(): boolean {
  return focusedElement !== null;
}

/** The cookies behind `document.cookie`. */
export interface PageCookies {
  /** Those that go to the page's address, as `a=1; b=2`. */
  read(): string;
  /** Set one, from a text such as `theme=dark; path=/; max-age=3600`. */
  write(text: string): void;
}

/** None in an app that never asks for them (`saved/document-cookie.ts`). */
let pageCookies: PageCookies = { read: () => '', write() {} };

/** Give `document` its cookies. */
export function setPageCookies(cookies: PageCookies): void {
  pageCookies = cookies;
}

/** The title shown now, and how the host is told of another (`page.ts`). */
let title = '';
let showTitle: (title: string) => void = () => {};

export function onDocumentTitle(show: (title: string) => void): void {
  showTitle = show;
}

/** The app's `<head>` has set the title. `null` when no `<head>` sets one. */
export function noteTitle(next: string | null): void {
  title = next ?? '';
}

export class PageDocument extends OutsideTarget {
  readonly nodeType = DOCUMENT;
  readonly nodeName = '#document';
  /** A page's scripts run once it is there. */
  readonly readyState = 'complete';
  /** Where a library asks which rules a page is laid out by. */
  readonly compatMode = 'CSS1Compat';

  get defaultView(): typeof globalThis {
    return globalThis;
  }

  get location(): unknown {
    return (globalThis as { readonly location?: unknown }).location;
  }

  /** Going there, as `location.href = …` does. */
  set location(address: unknown) {
    (this.location as { href: string }).href = String(address);
  }

  get title(): string {
    return title;
  }

  /** It stays until a component's `<head>` sets another. */
  set title(text: string) {
    title = String(text);
    showTitle(title);
  }

  get cookie(): string {
    return pageCookies.read();
  }

  set cookie(text: string) {
    pageCookies.write(String(text));
  }

  get visibilityState(): 'visible' | 'hidden' {
    return deviceNow().visible ? 'visible' : 'hidden';
  }

  get hidden(): boolean {
    return !deviceNow().visible;
  }

  hasFocus(): boolean {
    return deviceNow().visible;
  }

  get activeElement(): unknown {
    return focusedElement;
  }
}

export const pageDocument = new PageDocument();

/** Pass an element's event on to `document`, and then to `window`, as the last it comes to. */
export function passOutside(event: LeavingEvent): void {
  pageDocument.reach(event);
  windowEvents.reach(event);
}

/** The page itself was scrolled (`page-scroll.ts`). As in a browser, `document` hears of it first and then `window`. */
export function tellPageScrolled(): void {
  if (isHeardOutside('scroll')) {
    pageDocument.dispatchEvent(new Event('scroll'));
    windowEvents.dispatchEvent(new Event('scroll'));
  }
}
