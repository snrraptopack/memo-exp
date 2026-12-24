/**
 * The controls of an HTML form on a native page: `<input>`, `<textarea>`, `<select>` and `<button>`, and the
 * `<form>` that sends them.
 *
 * Lynx has fields for text. What it has no element for is made here of boxes and words: a checkbox and a radio
 * button, which `html.css` draws, and a `<select>`, which opens a list of its options.
 *
 * As in a browser, a control keeps its own state, so a form can be read as a whole (`new FormData(form)`)
 * without the app listening to each. `$forms` works through that too (`form.submit`).
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { inputText, setInputText } from '../../lynx/tree/elements';
import { addColorMark, colorValue, openColorSheet } from './color-field';
import { flushPage } from '../../lynx/tree/flush';
import { onPress, openLayer } from '../dialog/layer';
import { isPhone } from '../../lynx/platform';
import { middleOf, Range, valueInRange, type RangeLimits } from './range';

/** The part of a `NativeNode` this works on. */
export interface FieldNode {
  readonly localName: string;
  readonly element?: ElementRef;
  readonly pageId: number | undefined;
  readonly isPage: boolean;
  readonly parentNode: FieldNode | null;
  readonly childNodes: readonly FieldNode[];
  readonly textContent: string;
  readonly field: Field | undefined;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  /** Send an event of the web's own to the element's handlers. Gives false when one prevented what comes next. */
  fire(type: string, bubbles: boolean, more?: Readonly<Record<string, unknown>>): boolean;
  /** Put the classes for its state on the element: `:checked`. */
  showState(): void;
  focus(): void;
  /** Run handlers for something the page noticed itself, and show what they changed. */
  runFromPage(run: () => void): void;
  /** Close the `<dialog>` this is. */
  close(returnValue?: string): void;
}

/** The kinds of `<input>` that are a line of text. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'password', 'email', 'number', 'tel', 'search', 'url']);

/** What the control for an `<input>` of this type is. */
export function inputSort(type: string | null): Field['sort'] {
  const name = (type ?? 'text').toLowerCase();
  if (TEXT_TYPES.has(name)) {
    return 'text';
  }
  if (name === 'checkbox' || name === 'radio' || name === 'range' || name === 'color' || name === 'file' || name === 'hidden') {
    return name;
  }
  throw new Error(`auwla: <input type="${name}"> has no native counterpart. There are text, password, email, number, tel, search, url, checkbox, radio, range, color, file and hidden; for a button, use <button>.`);
}

/** How the page picks files, once the app has an `<input type="file">` (`src/build/native-build.ts`). */
type FilePicker = (options: { accept: string; multiple: boolean }) => Promise<File[]>;
let pickFiles: FilePicker | undefined;

export function setFilePicker(picker: FilePicker): void {
  pickFiles = picker;
}

/** The state of one control. */
export class Field {
  /** A toggle's, and an option's: null until the app or the person says. */
  private on: boolean | null = null;
  /** What the app gave: a toggle's or an option's value, and a hidden input's. */
  private given: string | null = null;
  /** The option the person or the app chose, by its value. */
  private chosen: string | null = null;
  /** The text the field had as it got the focus, to tell whether it changed. */
  private textBefore = '';
  files: readonly File[] = [];
  /** The slider of an `<input type="range">`. */
  private range: Range | undefined;
  /** Whether the finger that is on it has moved it. */
  private wasMoved = false;
  /** What shows the color of an `<input type="color">`. */
  private mark: ElementRef | undefined;
  /** The words a `<select>` shows. */
  private label: ElementRef | undefined;

  constructor(
    private readonly node: FieldNode,
    readonly sort: 'text' | 'checkbox' | 'radio' | 'range' | 'color' | 'file' | 'hidden' | 'select' | 'option' | 'button',
  ) {}

  get value(): string {
    switch (this.sort) {
      case 'text':
        return inputText(this.node.element!) ?? '';
      case 'checkbox':
      case 'radio':
        return this.given ?? this.node.getAttribute('value') ?? 'on';
      case 'range':
        return String(this.stand);
      case 'color':
        return colorValue(this.given ?? this.node.getAttribute('value'));
      case 'select':
        return this.option?.field!.value ?? '';
      case 'option':
        return this.given ?? this.node.getAttribute('value') ?? this.node.textContent;
      case 'file':
        return this.files.length === 0 ? '' : `C:\\fakepath\\${this.files[0]!.name}`;
      default:
        return this.given ?? this.node.getAttribute('value') ?? '';
    }
  }

  set value(value: string) {
    if (this.sort === 'text') {
      setInputText(this.node, value);
    } else if (this.sort === 'select') {
      this.chosen = value;
      this.showChoice();
    } else if (this.sort === 'file') {
      // A page can only empty it, as `input.value = ''` does.
      this.files = [];
    } else {
      this.given = String(value);
      this.showRange();
      this.showColor();
    }
  }

  get checked(): boolean {
    return this.on ?? this.node.hasAttribute('checked');
  }

  set checked(on: boolean) {
    this.on = on;
    this.node.showState();
    if (on && this.sort === 'radio') {
      for (const other of this.group()) {
        other.on = false;
        other.node.showState();
      }
    }
  }

  /** The other radio buttons of the same name, in the same form. */
  private group(): Field[] {
    const name = this.node.getAttribute('name');
    const scope = formOf(this.node) ?? rootOf(this.node);
    return name === null
      ? []
      : controlsIn(scope).filter((node) => node !== this.node && node.field?.sort === 'radio' && node.getAttribute('name') === name).map((node) => node.field!);
  }

  /** What pressing it does, once the app's own handlers have run. */
  press(): void {
    if (isDisabled(this.node)) {
      return;
    }
    if (this.sort === 'checkbox' || (this.sort === 'radio' && !this.checked)) {
      this.checked = this.sort === 'radio' || !this.checked;
      this.changed();
    } else if (this.sort === 'select') {
      void openOptions(this.node, this.options, this.option, (option) => {
        if (option !== this.option) {
          this.value = option.field!.value;
          this.changed();
        }
      });
    } else if (this.sort === 'color') {
      this.pickColor();
    } else if (this.sort === 'file') {
      void this.pick();
    } else if (this.sort === 'button') {
      const form = formOf(this.node);
      const type = (this.node.getAttribute('type') ?? 'submit').toLowerCase();
      if (form !== null && type === 'submit') {
        requestSubmit(form, this.node);
      } else if (form !== null && type === 'reset') {
        resetForm(form);
      }
    } else if (this.sort === 'text') {
      this.node.focus();
    }
  }

  private changed(): void {
    this.node.fire('input', true);
    this.node.fire('change', true);
  }

  private async pick(): Promise<void> {
    if (pickFiles === undefined) {
      throw new Error('auwla: this page has no way to pick files.');
    }
    const files = await pickFiles({ accept: this.node.getAttribute('accept') ?? '', multiple: this.node.hasAttribute('multiple') });
    if (files.length > 0) {
      this.files = files;
      this.changed();
      flushPage();
    }
  }

  /** The field has the focus, or has lost it: a text that is another by then has changed. */
  focused(has: boolean): void {
    if (has) {
      this.textBefore = this.value;
    } else if (this.value !== this.textBefore) {
      this.textBefore = this.value;
      this.node.fire('change', true);
    }
  }

  /** As it was before the person touched it. */
  reset(): void {
    this.on = null;
    this.chosen = null;
    if (this.sort === 'range' || this.sort === 'color') {
      this.given = null;
      this.showRange();
      this.showColor();
    }
    this.files = [];
    if (this.sort === 'text') {
      this.value = this.node.getAttribute('value') ?? '';
    } else if (this.sort === 'select') {
      this.showChoice();
    }
    this.node.showState();
  }

  // ---- A slider, `<input type="range">` ------------------------------------------------------

  private get limits(): RangeLimits {
    return { min: this.node.getAttribute('min'), max: this.node.getAttribute('max'), step: this.node.getAttribute('step') };
  }

  /** The number it stands at. */
  private get stand(): number {
    const { limits } = this;
    const written = Number.parseFloat(this.given ?? this.node.getAttribute('value') ?? '');
    return valueInRange(Number.isNaN(written) ? middleOf(limits) : written, limits);
  }

  /** Draw the slider in `element`, and have it follow the finger. */
  slideIn(element: ElementRef): void {
    this.range = new Range(element, this.node.pageId!, (share) => this.slideTo(share), () => {
      if (this.wasMoved) {
        this.wasMoved = false;
        this.node.runFromPage(() => this.node.fire('change', true));
      }
    });
    this.showRange();
  }

  private slideTo(share: number): void {
    if (isDisabled(this.node)) {
      return;
    }
    const before = this.stand;
    const [start, end] = [valueInRange(-Infinity, this.limits), valueInRange(Infinity, this.limits)];
    const next = valueInRange(start + share * (end - start), this.limits);
    if (next !== before) {
      this.wasMoved = true;
      this.value = String(next);
      this.node.runFromPage(() => this.node.fire('input', true));
    }
  }

  /** Show where it stands, as its value or its limits have changed. */
  showRange(): void {
    this.range?.show(this.stand, this.limits);
  }

  // ---- A color, `<input type="color">` ---------------------------------------------------------

  /** Show the color in `element`. */
  colorIn(element: ElementRef): void {
    this.mark = addColorMark(element, this.node.pageId!);
    this.showColor();
  }

  /** Show the color it has, as that has changed. */
  showColor(): void {
    if (this.mark !== undefined) {
      __SetInlineStyles(this.mark, `background-color: ${this.value};`);
    }
  }

  /** Open the picker. As in a browser, `input` comes for each color on the way, and `change` at the end. */
  private pickColor(): void {
    const page = rootOf(this.node);
    if (!page.isPage) {
      return;
    }
    const before = this.value;
    openColorSheet({
      page: page.element!,
      pageId: this.node.pageId!,
      hex: before,
      changed: (hex) => {
        this.value = hex;
        this.node.runFromPage(() => this.node.fire('input', true));
      },
      closed: () => {
        if (this.value !== before) {
          this.node.runFromPage(() => this.node.fire('change', true));
        }
      },
    });
  }

  // ---- A <select> ----------------------------------------------------------------------------

  get options(): FieldNode[] {
    return this.node.childNodes.filter((child) => child.localName === 'option');
  }

  /** The option it stands on: the one chosen, or the one marked, or the first. */
  private get option(): FieldNode | undefined {
    const { options } = this;
    return options.find((option) => this.chosen !== null && option.field!.value === this.chosen)
      ?? options.find((option) => option.hasAttribute('selected'))
      ?? options[0];
  }

  /** Give a `<select>` its words and its arrow. */
  dress(): void {
    const pageId = this.node.pageId!;
    const words = __CreateText(pageId);
    __SetClasses(words, 'aw-select-words');
    this.label = __CreateRawText('');
    __AppendElement(words, this.label);
    const arrow = __CreateText(pageId);
    __SetClasses(arrow, 'aw-select-arrow');
    __AppendElement(arrow, __CreateRawText('▾'));
    __AppendElement(this.node.element!, words);
    __AppendElement(this.node.element!, arrow);
  }

  /** Show the option it stands on, as its options or its value have changed. */
  showChoice(): void {
    if (this.label !== undefined) {
      __SetAttribute(this.label, 'text', this.option?.textContent ?? '');
    }
  }
}

// ---- Forms ---------------------------------------------------------------------------------

/** The `<form>` a control belongs to. */
export function formOf(node: FieldNode): FieldNode | null {
  for (let parent = node.parentNode; parent !== null; parent = parent.parentNode) {
    if (parent.localName === 'form') {
      return parent;
    }
  }
  return null;
}

function rootOf(node: FieldNode): FieldNode {
  let root = node;
  while (root.parentNode !== null) {
    root = root.parentNode;
  }
  return root;
}

/** Whether a control is disabled, by itself or by a `<fieldset>` around it. */
export function isDisabled(node: FieldNode): boolean {
  for (let current: FieldNode | null = node; current !== null; current = current.parentNode) {
    if (current.hasAttribute('disabled') && (current === node || current.localName === 'fieldset')) {
      return true;
    }
  }
  return false;
}

/** Every control in `node`, in the order they are written. */
export function controlsIn(node: FieldNode): FieldNode[] {
  return node.childNodes.flatMap((child) => (child.field !== undefined && child.localName !== 'option' ? [child] : controlsIn(child)));
}

/** What a form sends: `new FormData(form, submitter)`. */
export function formEntries(form: FieldNode, submitter?: FieldNode | null): [string, string | File][] {
  const entries: [string, string | File][] = [];
  for (const control of controlsIn(form)) {
    const name = control.getAttribute('name');
    const field = control.field!;
    if (name === null || name === '' || isDisabled(control) || (field.sort === 'button' && control !== submitter)) {
      continue;
    }
    if (field.sort === 'file') {
      entries.push(...field.files.map((file): [string, File] => [name, file]));
    } else if ((field.sort !== 'checkbox' && field.sort !== 'radio') || field.checked) {
      entries.push([name, field.value]);
    }
  }
  return entries;
}

/**
 * Send a form, as pressing its button or Enter in one of its fields does. A `required` field left empty gets
 * the focus instead. Nothing is sent by the page itself: that is for the form's `onSubmit`.
 */
export function requestSubmit(form: FieldNode, submitter: FieldNode | null = null): void {
  if (!form.hasAttribute('novalidate') && submitter?.hasAttribute('formnovalidate') !== true) {
    const missing = controlsIn(form).find((control) => control.hasAttribute('required') && !isDisabled(control) && !isFilled(control, form));
    if (missing !== undefined) {
      missing.fire('invalid', false);
      if (missing.field!.sort === 'text') {
        missing.focus();
      }
      return;
    }
  }
  const goesOn = form.fire('submit', true, { submitter });
  if (goesOn && (submitter?.getAttribute('formmethod') ?? form.getAttribute('method')) === 'dialog') {
    // `<form method="dialog">` closes the dialog it is in, with the button's value.
    dialogAround(form)?.close(submitter?.field!.value || undefined);
  }
}

function dialogAround(form: FieldNode): FieldNode | null {
  let node: FieldNode | null = form;
  while (node !== null && node.localName !== 'dialog') {
    node = node.parentNode;
  }
  return node;
}

function isFilled(control: FieldNode, form: FieldNode): boolean {
  const field = control.field!;
  if (field.sort === 'radio') {
    const name = control.getAttribute('name');
    return controlsIn(form).some((other) => other.field!.sort === 'radio' && other.getAttribute('name') === name && other.field!.checked);
  }
  return field.sort === 'checkbox' ? field.checked : field.value !== '';
}

export function resetForm(form: FieldNode): void {
  if (form.fire('reset', true)) {
    controlsIn(form).forEach((control) => control.field!.reset());
  }
}

/** The control a `<label>` is for: the one its `for` names, or the first in it. */
export function labelledBy(label: FieldNode): FieldNode | undefined {
  const id = label.getAttribute('for') ?? label.getAttribute('htmlFor');
  return id === null ? controlsIn(label)[0] : controlsIn(rootOf(label)).find((control) => control.getAttribute('id') === id);
}

/**
 * The names a page's code knows a form's elements by, for `instanceof`: `$forms` takes only an event whose
 * element is an `HTMLFormElement`. They tell the native tree's nodes by their tag, and make none.
 */
export function installFormGlobals(): void {
  for (const [name, tag] of [
    ['HTMLFormElement', 'form'], ['HTMLInputElement', 'input'], ['HTMLTextAreaElement', 'textarea'],
    ['HTMLSelectElement', 'select'], ['HTMLButtonElement', 'button'],
  ] as const) {
    (globalThis as unknown as Record<string, unknown>)[name] ??= class {
      static [Symbol.hasInstance](value: unknown): boolean {
        return typeof value === 'object' && value !== null && (value as { localName?: unknown }).localName === tag;
      }
    };
  }
}

// ---- What a <select> opens ----------------------------------------------------------------

/** The room between a `<select>` and its options, and at the edges of the window, in pixels. */
const MENU_GAP = 4;

/** The least height that options are shown in below their `<select>`, when there is more above it. */
const MENU_LEAST = 200;

/**
 * Show the options of `select`: from the bottom of the page on a phone, and right below it in a window, as browsers do.
 * `choose` gets the one the person presses.
 */
async function openOptions(select: FieldNode, options: readonly FieldNode[], current: FieldNode | undefined, choose: (option: FieldNode) => void): Promise<void> {
  const page = rootOf(select);
  if (!page.isPage || options.length === 0) {
    return;
  }

  const menu = isPhone() ? undefined : await menuPlace(select.element!, page.element!);
  const place = menu?.style;
  const kind = place === undefined ? '' : ' aw-menu';
  const pageId = select.pageId!;
  const sheet = __CreateScrollView(pageId);
  __SetAttribute(sheet, 'scroll-orientation', 'vertical');
  __SetClasses(sheet, `aw-sheet${kind}`);
  if (place !== undefined) {
    __SetInlineStyles(sheet, place);
  }
  const layer = openLayer({ page: page.element!, pageId, classes: `aw-sheet-layer${place === undefined ? '' : ' aw-menu-layer'}`, content: sheet });

  for (const option of options) {
    const row = __CreateView(pageId);
    const off = option.hasAttribute('disabled');
    __SetClasses(row, `aw-sheet-row${place === undefined ? '' : ' aw-menu-row'}${option === current ? ' aw-sheet-current' : ''}${off ? ' aw-sheet-off' : ''}`);
    if (menu !== undefined) {
      // As wide as the list, so that the one chosen now is marked from side to side.
      __SetInlineStyles(row, `min-width: ${menu.width}px;`);
    }
    __SetAttribute(row, 'accessibility-element', true);
    __SetAttribute(row, 'accessibility-label', option.textContent);
    __SetAttribute(row, 'accessibility-status', option === current ? 'selected' : '');
    const words = __CreateText(pageId);
    __SetClasses(words, `aw-sheet-words${place === undefined ? '' : ' aw-menu-words'}`);
    __AppendElement(words, __CreateRawText(option.textContent));
    __AppendElement(row, words);
    onPress(row, () => {
      if (!off) {
        layer.close();
        choose(option);
      }
    });
    __AppendElement(sheet, row);
  }
  // In a window it opens once Lynx has said where the `<select>` is, and by then nothing else flushes.
  flushPage();
}

/** Where the options of a `<select>` go in a window, as a style, and how wide they are at least: below it, or above it when there is more room. */
async function menuPlace(select: ElementRef, page: ElementRef): Promise<{ readonly style: string; readonly width: number } | undefined> {
  const [box, all] = await Promise.all([select, page].map(boxOf));
  if (box === undefined || all === undefined) {
    return undefined;
  }
  const below = all.height - (box.top + box.height) - 2 * MENU_GAP;
  const above = box.top - 2 * MENU_GAP;
  const vertical = below >= MENU_LEAST || below >= above
    ? `top: ${box.top + box.height + MENU_GAP}px; max-height: ${below}px;`
    : `bottom: ${all.height - box.top + MENU_GAP}px; max-height: ${above}px;`;
  return {
    style: `${vertical} left: ${box.left}px; min-width: ${box.width}px; max-width: ${Math.max(box.width, all.width - box.left - MENU_GAP)}px;`,
    // Without the line around the list.
    width: box.width - 2,
  };
}

/** Where Lynx has laid out an element, or nothing when it is gone. */
function boxOf(element: ElementRef): Promise<{ readonly left: number; readonly top: number; readonly width: number; readonly height: number } | undefined> {
  return new Promise((resolve) => {
    __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
      resolve(code === 0 ? data as { left: number; top: number; width: number; height: number } : undefined);
    });
  });
}
