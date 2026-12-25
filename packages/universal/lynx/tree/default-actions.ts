/**
 * What a browser does itself with a press or the Enter key, once the app's handlers have run and none said not to: follow
 * a link, press a button, turn a checkbox on, unfold a `<details>`, send a form.
 */
import { isSummary } from '../../elements/details/details';
import { controlsIn, formOf, labelledBy, requestSubmit } from '../../elements/form/forms';
import { openLink } from '../pages/open-link';
import { currentLocation } from '../web-platform/location';
import { ancestorsOf } from './ancestors';
import { DIALOG_TAG } from './native-kind';
import type { NativeNode } from './native-tree';

/** The tags that do something themselves when they are pressed, so they listen for it without the app: a dialog closes. */
export const PRESSED_TAGS: ReadonlySet<string> = new Set(['a', DIALOG_TAG, 'button', 'input', 'label', 'select', 'summary']);

/** What comes after the handlers for `type`, which `heard` was told of. `path` leads from the event's target up. */
export function actOn(type: string, heard: NativeNode, path: readonly NativeNode[]): void {
  if (__AUWLA_HTML__ && type === 'keydown' && heard.localName === 'input') {
    sendFormOf(heard);
  } else if (type === 'click') {
    press(path);
  }
}

/** Enter in a field sends its form, as pressing the form's button does. */
function sendFormOf(input: NativeNode): void {
  const form = formOf(input);
  if (form !== null) {
    const isSubmit = (control: NativeNode) => control.field!.sort === 'button' && (control.getAttribute('type') ?? 'submit') === 'submit';
    requestSubmit(form, controlsIn(form).find(isSubmit) ?? null);
  }
}

/** Do what the nearest thing there is to press does. */
function press(path: readonly NativeNode[]): void {
  const control = path.find((node) => node.localName === 'a' || node.localName === 'label' || node.field !== undefined || (__AUWLA_HTML__ && isSummary(node)));
  if (control === undefined) {
    return;
  }
  if (__AUWLA_HTML__ && control.localName === 'summary') {
    const details = control.parentNode!;
    details.open = !details.open;
  } else if (control.field !== undefined) {
    control.field.press();
  } else if (__AUWLA_HTML__ && control.localName === 'label') {
    labelledBy(control)?.field?.press();
  } else {
    follow(control);
  }
}

// ---- Links ---------------------------------------------------------------------------------------

/** Follows a link to `href`. `inMenu` says that it stands in a `<nav>`, as the tabs of an app do. */
export type LinkFollower = (href: string, inMenu: boolean) => void;

/** What following a link does: the page sets it to the router's navigation (`router.ts`). */
let followLink: LinkFollower | null = null;

/** The address of the page shown, which a link's `href` is relative to. Set beside `followLink`. */
let shownAddress: () => string | undefined = () => currentLocation()?.href;

/**
 * Set what following a link does, or clear it with null. `address` gives the page it follows them
 * from: a router has one even where the app has no server, and so no `location`.
 */
export function setLinkFollower(next: LinkFollower | null, address?: () => string): void {
  followLink = next;
  shownAddress = address ?? (() => currentLocation()?.href);
}

/** Takes a link whose file is to be kept, and not shown, and says whether it did. `address` is where the link leads. */
export type FileKeeper = (link: NativeNode, address: string) => boolean;

let keepFile: FileKeeper | null = null;

/** Set what keeps the file of a link with `download` (`apis/download/page.ts`), or clear it with null. */
export function setFileKeeper(keeper: FileKeeper | null): void {
  keepFile = keeper;
}

function follow(link: NativeNode): void {
  const href = link.getAttribute('href');
  if (href === null || keepFile?.(link, wholeAddress(href)) === true) {
    return;
  }
  if (followLink !== null) {
    followLink(href, ancestorsOf(link).some((node) => node.localName === 'nav' || node.getAttribute('role') === 'navigation'));
  } else {
    // An app without routes has no pages of its own, so every link leads out of it.
    openLink(href);
  }
}

/** Where a link leads, as a whole address: `/stores` is `https://shop.dev/stores`. */
export function wholeAddress(href: string): string {
  try {
    return new URL(href, shownAddress()).href;
  } catch {
    // Not an address, or relative to a page that has none: a browser gives it as written.
    return href;
  }
}
