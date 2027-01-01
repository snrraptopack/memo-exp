/**
 * The state of the controls of an HTML form on a native page: `<input>`, `<textarea>`, `<select>` and `<button>`.
 *
 * Lynx has fields for text. What it has no element for is made here of boxes and words: a checkbox and a radio
 * button, which `html.css` draws, and a `<select>`, which opens a list of its options.
 *
 * As in a browser, a control keeps its own state, so a form can be read as a whole (`new FormData(form)`, `forms.ts`)
 * without the app listening to each. `$forms` works through that too (`form.submit`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { isAndroid } from '../../lynx/platform';
import { hintsOf, lettersAsShown, lettersOf, stylesChangeLetters, type Hints } from '../../lynx/styles/style-notes';
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { beforeFlush, flushPage } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { addColorMark, colorValue, openColorSheet } from './color-field';
import { controlsIn, formOf, isDisabled, requestSubmit, resetForm, rootOf } from './forms';
import { middleOf, Range, valueInRange, type RangeLimits } from './range';
import { openOptions } from './select-options';
import { inputText, setInputText } from './text-field';

/** How the page picks files, once the app has an `<input type="file">` (`src/build/native-build.ts`). */
type FilePicker = (options: { accept: string; multiple: boolean }) => Promise<File[]>;
let pickFiles: FilePicker | undefined;

export function setFilePicker(picker: FilePicker): void {
  pickFiles = picker;
}

/** A `style` that says how tall the field is. */
const OWN_HEIGHT = /(?:^|;)\s*(?:min-)?height\s*:/i;

/** What a `<select>` that stands on none of its options has for their value. No text of an app is this. */
const NO_OPTION = '\0';

/** The state of one control. */
export class Field {
  /** The last `type` that a text field was given, to tell when it becomes one for a password, or is one no more. */
  type: string | null = null;
  /** A toggle's, and an option's: null until the app or the person says. */
  private on: boolean | null = null;
  /** What the app or the person gave a slider or a color field. */
  private given: string | null = null;
  /** The value the app gave a `<select>` that none of its options had. */
  private awaited: string | null = null;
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
  /** Whether `follow` is to run with the next flush. */
  private isFollowing = false;

  constructor(
    private readonly node: NativeNode,
    readonly sort: 'text' | 'checkbox' | 'radio' | 'range' | 'color' | 'file' | 'hidden' | 'select' | 'option' | 'button',
  ) {}

  /** Whether it is a checkbox or a radio button. */
  get isToggle(): boolean {
    return this.sort === 'checkbox' || this.sort === 'radio';
  }

  get value(): string {
    switch (this.sort) {
      case 'text':
        return inputText(this.node.element!) ?? '';
      case 'checkbox':
      case 'radio':
        return this.node.getAttribute('value') ?? 'on';
      case 'range':
        return String(this.stand);
      case 'color':
        return colorValue(this.given ?? this.node.getAttribute('value'));
      case 'select':
        return this.option?.field!.value ?? '';
      case 'option':
        return this.node.getAttribute('value') ?? this.node.textContent;
      case 'file':
        return this.files.length === 0 ? '' : `C:\\fakepath\\${this.files[0]!.name}`;
      default:
        return this.node.getAttribute('value') ?? '';
    }
  }

  set value(value: string) {
    if (this.sort === 'text') {
      setInputText(this.node, value);
    } else if (this.sort === 'select') {
      const option = this.options.find((one) => one.field!.value === String(value));
      this.chooseOnly(option);
      if (option === undefined) {
        // Its options may come later.
        this.awaited = String(value);
      }
    } else if (this.sort === 'file') {
      // A page can only empty it, as `input.value = ''` does.
      this.files = [];
    } else if (this.sort === 'range' || this.sort === 'color') {
      this.given = String(value);
      this.showRange();
      this.showColor();
    } else {
      // Of the others it is the attribute, as in a browser: `input[value=eco]` finds it, however it was set.
      this.node.setAttribute('value', String(value));
      choiceChanged(this.node);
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
      void openOptions(this.node, this.options, this.takesMore, (option) => {
        if (this.takesMore) {
          option.field!.selected = !option.field!.selected;
          this.changed();
        } else if (option !== this.option) {
          this.chooseOnly(option);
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

  /** The field has the focus, or has lost it. */
  focused(has: boolean): void {
    if (has) {
      this.textBefore = this.value;
    } else {
      this.finishText();
    }
  }

  /** The person is done with the text, as they left the field or pressed Enter: one that is another by now has changed. */
  finishText(): void {
    if (this.value !== this.textBefore) {
      this.textBefore = this.value;
      this.node.fire('change', true);
    }
  }

  /** As it was before the person touched it. */
  reset(): void {
    this.on = null;
    this.awaited = null;
    if (this.sort === 'range' || this.sort === 'color') {
      this.given = null;
      this.showRange();
      this.showColor();
    }
    this.files = [];
    if (this.sort === 'text') {
      this.value = this.node.getAttribute('value') ?? '';
    } else if (this.sort === 'select') {
      this.options.forEach((option) => { option.field!.on = null; });
      this.showChoice();
    }
    this.node.showState();
  }

  // ---- How it looks ----------------------------------------------------------------------------

  /** The classes that `html.css` draws it by. */
  get classes(): readonly string[] {
    switch (this.sort) {
      case 'text':
      case 'select':
        return this.node.isInRow ? ['aw-field', 'aw-in-row'] : ['aw-field'];
      case 'checkbox':
      case 'radio':
        return ['aw-toggle', `aw-${this.sort}`];
      case 'range':
        return ['aw-range'];
      case 'color':
        return ['aw-color'];
      case 'file':
      case 'hidden':
        return ['aw-hidden'];
      default:
        return [];
    }
  }

  /** Draw what this type of `<input>` shows in `box`. */
  drawIn(box: ElementRef): void {
    if (this.isToggle) {
      const mark = __CreateView(this.node.pageId!);
      __SetClasses(mark, 'aw-toggle-mark');
      __AppendElement(box, mark);
    } else if (this.sort === 'range') {
      this.slideIn(box);
    } else if (this.sort === 'color') {
      this.mark = addColorMark(box, this.node.pageId!);
      this.showColor();
    }
  }

  /** Whether it has a line of text in it: an `<input>`, a `<textarea>` or a `<select>`. */
  private get hasText(): boolean {
    return this.sort === 'text' || this.sort === 'select';
  }

  /**
   * How tall a text field is that says nothing of it: its lines and its padding. The height in `html.css` is for one as a
   * browser first shows it.
   *
   * On Android a field of one line is at least that tall, and as tall as the button beside it, as in a browser. One with a
   * least height or a style of its own keeps those. A `<textarea>` keeps its height too, or it would grow with what is
   * typed. The desktop's Lynx has a field without a height go on without end, so there each keeps this one.
   */
  get style(): string {
    if (!this.hasText) {
      return '';
    }
    const isArea = this.node.localName === 'textarea';
    const { tall, heightAtLeast, padTop, padBottom, edgeTop, edgeBottom }: Hints = this.node.allClasses === '' ? {} : hintsOf(this.node);
    const rows = isArea ? Number(this.node.getAttribute('rows') ?? 2) : 1;
    if (tall === true || (isArea && rows === 1)) {
      return '';
    }
    const hasEdges = edgeTop !== undefined || edgeBottom !== undefined;
    const hasOwnHeight = hasEdges || padTop !== undefined || padBottom !== undefined;
    // A line, its padding and its border, of a pixel unless a rule says otherwise. Segoe UI's letters need 1.33. The desktop
    // draws the box a pixel lower on some places of the page than on others, and the hint in it a pixel further down than
    // what is typed, and cuts off what stands out: with less than this a "g" lost its tail.
    const edges = hasEdges ? `${edgeTop ?? '1px'} + ${edgeBottom ?? '1px'}` : '2px';
    const height = hasOwnHeight ? `calc(${isArea ? rows * 1.5 : 1.4}em + ${padTop ?? '2px'} + ${padBottom ?? '2px'} + ${edges})` : '1.8em';
    if (isAndroid() && !isArea && heightAtLeast !== true && !OWN_HEIGHT.test(this.node.getAttribute('style') ?? '')) {
      return `height: auto; min-height: ${height}; `;
    }
    return hasOwnHeight ? `height: ${height}; ` : '';
  }

  /**
   * Show other letters than are written, where `text-transform` asks for them. What is typed in a field stays as it is, for
   * the form sends that: the field itself shows it otherwise on Android (`FieldLetters.java`). The desktop's cannot.
   */
  private showLetters(): void {
    if (!stylesChangeLetters() || this.node.element === undefined) {
      return;
    }
    if (this.sort === 'select') {
      this.showChoice();
      return;
    }
    if (this.sort !== 'text') {
      return;
    }
    const hint = this.node.getAttribute('placeholder');
    if (hint !== null) {
      __SetAttribute(this.node.element, 'placeholder', lettersAsShown(hint, this.node));
    }
    if (isAndroid()) {
      __SetAttribute(this.node.element, 'letters', lettersOf(this.node) ?? 'none');
    }
  }

  /**
   * Its classes are others, or those around it, so its height may be too. That waits for the flush: a style may ask for
   * what it stands in (`.search input`), and that is there only then.
   */
  follow(): void {
    if (this.isFollowing || !this.hasText) {
      return;
    }
    this.isFollowing = true;
    beforeFlush(() => {
      this.isFollowing = false;
      if (this.node.element !== undefined && !isDestroyed()) {
        this.node.showStyle();
        this.showLetters();
      }
    });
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
  private slideIn(element: ElementRef): void {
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

  /** Show where a slider stands, as its value or its limits have changed. */
  showRange(): void {
    this.range?.show(this.stand, this.limits);
  }

  // ---- A color, `<input type="color">` ---------------------------------------------------------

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

  /** Whether a `<select>` takes more than one: `<select multiple>`. */
  private get takesMore(): boolean {
    return this.node.hasAttribute('multiple');
  }

  get options(): NativeNode[] {
    return this.node.childNodes.filter((child) => child.localName === 'option');
  }

  /** The options that are chosen, in the order they are written. */
  get chosenOptions(): NativeNode[] {
    const { options } = this;
    if (!this.takesMore && this.awaited !== null) {
      // A value that no option has leaves it on none, as in a browser.
      return options.filter((option) => option.field!.value === this.awaited).slice(0, 1);
    }
    const marked = options.filter((option) => option.field!.on ?? option.hasAttribute('selected'));
    if (this.takesMore) {
      return marked;
    }
    // The last one marked, as in a browser, or the first that can be chosen.
    return marked.length > 0 ? marked.slice(-1) : options.filter((option) => !option.hasAttribute('disabled')).slice(0, 1);
  }

  /** The option it stands on, the first of several. */
  private get option(): NativeNode | undefined {
    return this.chosenOptions[0];
  }

  /** Which option it stands on, or -1 for none. */
  get chosenIndex(): number {
    const { option } = this;
    return option === undefined ? -1 : this.options.indexOf(option);
  }

  set chosenIndex(index: number) {
    this.chooseOnly(this.options[index]);
  }

  /** Whether an option is chosen, by the `<select>` it is in. */
  get selected(): boolean {
    return this.select?.chosenOptions.includes(this.node) ?? this.on ?? this.node.hasAttribute('selected');
  }

  set selected(is: boolean) {
    const { select } = this;
    if (select === undefined || select.takesMore) {
      this.on = is;
      select?.showChoice();
    } else if (is) {
      select.chooseOnly(this.node);
    } else if (this.selected) {
      this.on = false;
      select.awaited = null;
      select.showChoice();
    }
  }

  /** The `<select>` that an option is in. */
  private get select(): Field | undefined {
    return ancestorsOf(this.node).find(({ localName }) => localName === 'select')?.field;
  }

  /** Stand on this option and no other, or on none. */
  private chooseOnly(option: NativeNode | undefined): void {
    this.awaited = option === undefined ? NO_OPTION : null;
    this.options.forEach((other) => { other.field!.on = other === option; });
    this.showChoice();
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
      const words = this.chosenOptions.map((option) => option.textContent.trim()).join(', ');
      __SetAttribute(this.label, 'text', lettersAsShown(words, this.node));
    }
  }
}

/** `node` is a `<select>` or an option, and is another now or holds something else: the `<select>` may show other words. */
export function choiceChanged(node: NativeNode): void {
  if (node.localName === 'select' || node.localName === 'option') {
    ancestorsOf(node).find(({ localName }) => localName === 'select')?.field?.showChoice();
  }
}
