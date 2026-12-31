/**
 * What an element has in a browser because of its tag: the `value` of a field, `showModal()` of a dialog, `play()` of a
 * film, the `href` of a link, and `scrollTop` of what scrolls. (What every element has is in `element-members.ts`.)
 *
 * In a browser each tag has a class of its own for them. Here every node is a `NativeNode`, so that Lynx's engine finds
 * the same fields in the same places on each. So the members are all here, each on a line or two, and hand over to the
 * element's own part of the package: its form control (`field`), its dialog (`modal`), its player (`player`), what it
 * knows of its scrolling (`scrolling`). On an element without that they do nothing, or give what a browser gives for none.
 */
import type { Canvas } from '../../elements/canvas/canvas';
import type { CanvasRenderingContext2D } from '../../elements/canvas/context';
import type { Modal } from '../../elements/dialog/modal';
import type { Field } from '../../elements/form/fields';
import { controlsIn, formEntries, formOf, requestSubmit, resetForm } from '../../elements/form/forms';
import { inputText, selectText, textSelection } from '../../elements/form/text-field';
import { numberOf, validityOf, type Validity } from '../../elements/form/validity';
import type { Picture } from '../../elements/image/picture';
import type { Player } from '../../elements/video/player';
import { ancestorsOf } from './ancestors';
import { callMethod } from './call-method';
import { actOn, wholeAddress } from './default-actions';
import { ElementMembers } from './element-members';
import type { NativeKind } from './native-kind';
import { wholeWithin } from '../layout/far-rows';
import type { NativeNode } from './native-tree';
import { capture, hasCapture, releaseCapture } from './pointer-capture';
import { scrollIntoView, scrollHeightOf, scrollingOf, scrollOptions, type IntoViewOptions, type Scrolling, type ScrollOptions } from './scrolling';

/** The `type` of a control that is given none. */
const TYPE_OF_TAG: Readonly<Record<string, string>> = { button: 'submit', input: 'text', select: 'select-one', textarea: 'textarea' };

/** What shows something that is elsewhere. */
const SOURCED_TAGS: ReadonlySet<string> = new Set(['img', 'video', 'audio', 'source', 'iframe']);

export abstract class TagMembers extends ElementMembers {
  abstract readonly localName: string;
  abstract readonly kind: NativeKind | undefined;
  abstract readonly picture: Picture | undefined;
  abstract readonly canvas: Canvas | undefined;
  abstract readonly field: Field | undefined;
  abstract readonly modal: Modal | undefined;
  abstract readonly player: Player | undefined;
  abstract readonly scrolling: Scrolling | undefined;
  abstract fire(type: string, bubbles: boolean): boolean;

  private get node(): NativeNode {
    return this as unknown as NativeNode;
  }

  // ---- A control of a form (`elements/form/`) --------------------------------------------------

  /** A control's value: the text of a field, the option a `<select>` stands on. */
  get value(): string {
    const { element } = this.node;
    return this.field?.value ?? (element === undefined ? '' : inputText(element) ?? '');
  }

  /** Compiled code writes it as a property. */
  set value(value: unknown) {
    const text = value == null ? '' : String(value);
    if (this.field !== undefined) {
      this.field.value = text;
    } else if (this.node.element !== undefined) {
      this.kind?.applyValue?.(this.node, text);
    }
  }

  /** The number of a slider or a number field, and `NaN` where there is none. Undefined for what is no `<input>`. */
  get valueAsNumber(): number | undefined {
    return this.localName === 'input' ? numberOf(this) : undefined;
  }

  set valueAsNumber(number: number) {
    this.value = Number.isNaN(number) ? '' : number;
  }

  /** Whether what is in a field is what it asks for: a number, one within `min` and `max`, anything at all. */
  get validity(): Validity | undefined {
    return this.field === undefined ? undefined : validityOf(this);
  }

  /** Whether a checkbox or a radio button is on. */
  get checked(): boolean {
    return this.field?.checked ?? false;
  }

  set checked(on: unknown) {
    if (this.field !== undefined) {
      this.field.checked = Boolean(on);
    }
  }

  /** The options of a `<select>`. Undefined for any other element, as are those below. */
  get options(): NativeNode[] | undefined {
    return this.field?.sort === 'select' ? this.field.options : undefined;
  }

  get selectedOptions(): NativeNode[] | undefined {
    return this.field?.sort === 'select' ? this.field.chosenOptions : undefined;
  }

  /** Which option a `<select>` stands on, or -1 for none. */
  get selectedIndex(): number | undefined {
    return this.field?.sort === 'select' ? this.field.chosenIndex : undefined;
  }

  set selectedIndex(index: number) {
    if (this.field?.sort === 'select') {
      this.field.chosenIndex = index;
    }
  }

  /** Whether an `<option>` is chosen. */
  get selected(): boolean | undefined {
    return this.field?.sort === 'option' ? this.field.selected : undefined;
  }

  set selected(is: unknown) {
    if (this.field?.sort === 'option') {
      this.field.selected = Boolean(is);
    }
  }

  // Compiled code writes these as properties where their value may change: `required={isNew}`.

  get multiple(): boolean {
    return this.hasAttribute('multiple');
  }

  set multiple(is: unknown) {
    this.toggleAttribute('multiple', Boolean(is));
  }

  get required(): boolean {
    return this.hasAttribute('required');
  }

  set required(is: unknown) {
    this.toggleAttribute('required', Boolean(is));
  }

  get readOnly(): boolean {
    return this.hasAttribute('readonly');
  }

  set readOnly(is: unknown) {
    this.toggleAttribute('readonly', Boolean(is));
  }

  /** The files picked in an `<input type="file">`. */
  get files(): readonly File[] | null {
    return this.field?.sort === 'file' ? this.field.files : null;
  }

  get name(): string {
    return this.getAttribute('name') ?? '';
  }

  set name(value: string) {
    this.setAttribute('name', value == null ? '' : String(value));
  }

  get type(): string {
    if (this.localName === 'select' && this.multiple) {
      return 'select-multiple';
    }
    return this.getAttribute('type') ?? TYPE_OF_TAG[this.localName] ?? '';
  }

  set type(value: string) {
    this.setAttribute('type', value == null ? '' : String(value));
  }

  /** The form a control is in. */
  get form(): NativeNode | null {
    return formOf(this.node);
  }

  /** Give a field the focus, which opens the phone's keyboard. */
  focus(): void {
    callMethod(this.node, 'focus');
  }

  /** Take the focus from a field, which closes the phone's keyboard. */
  blur(): void {
    callMethod(this.node, 'blur');
  }

  /** Where the selected part of a field's text begins, or the cursor stands. Null for what is no field for text. */
  get selectionStart(): number | null {
    return this.field?.sort === 'text' ? textSelection(this.node.element!).start : null;
  }

  set selectionStart(start: number | null) {
    this.setSelectionRange(start, Math.max(start ?? 0, this.selectionEnd ?? 0));
  }

  get selectionEnd(): number | null {
    return this.field?.sort === 'text' ? textSelection(this.node.element!).end : null;
  }

  set selectionEnd(end: number | null) {
    this.setSelectionRange(Math.min(this.selectionStart ?? 0, end ?? 0), end);
  }

  /** Select a part of a field's text, or put the cursor between two letters. */
  setSelectionRange(start: number | null, end: number | null): void {
    if (this.field?.sort === 'text') {
      selectText(this.node, start ?? 0, end ?? 0);
    }
  }

  /** Select all of a field's text. */
  select(): void {
    this.setSelectionRange(0, this.value.length);
  }

  // ---- A `<form>` ------------------------------------------------------------------------------

  /** The controls of a form. */
  get elements(): NativeNode[] {
    wholeWithin(this.node);
    return controlsIn(this.node);
  }

  /** What `new FormData(form, submitter)` reads (`web-platform/form-data.ts`). */
  formEntries(submitter?: NativeNode | null): [string, string | File][] {
    if (this.localName === 'form') {
      return formEntries(this.node, submitter);
    }
    throw new TypeError(`auwla: a FormData reads a <form>, not a <${this.localName}>.`);
  }

  requestSubmit(submitter?: NativeNode | null): void {
    requestSubmit(this.node, submitter ?? null);
  }

  reset(): void {
    resetForm(this.node);
  }

  // ---- What is pressed -------------------------------------------------------------------------

  /** Press the element from code, as on the web. */
  click(): void {
    if (this.fire('click', true)) {
      actOn('click', this.node, ancestorsOf(this.node));
    }
  }

  /**
   * Where a link leads, as a whole address, and `getAttribute('href')` gives it as written. Undefined for an element that
   * is not a link.
   */
  get href(): string | undefined {
    if (this.localName !== 'a') {
      return undefined;
    }
    const written = this.getAttribute('href');
    return written === null ? '' : wholeAddress(written);
  }

  set href(address: unknown) {
    this.setAttribute('href', String(address));
  }

  // `download` comes with what keeps the file (`apis/download/page.ts`). Named here, it would bring that into every app.

  get target(): string | undefined {
    return this.ofLink('target');
  }

  set target(target: unknown) {
    this.setAttribute('target', String(target));
  }

  get rel(): string | undefined {
    return this.ofLink('rel');
  }

  set rel(rel: unknown) {
    this.setAttribute('rel', String(rel));
  }

  /** An attribute of a link, empty when it is not there. Undefined for an element that is no link. */
  private ofLink(name: string): string | undefined {
    return this.localName === 'a' ? this.getAttribute(name) ?? '' : undefined;
  }

  /** Have the rest of this touch for this element, as on the web: what it is in does not scroll meanwhile. */
  setPointerCapture(pointerId: number): void {
    capture(this.node, pointerId);
  }

  releasePointerCapture(_pointerId?: number): void {
    releaseCapture(this.node);
  }

  hasPointerCapture(pointerId: number): boolean {
    return hasCapture(this.node, pointerId);
  }

  // ---- A `<dialog>` or a `<details>` (`elements/dialog/`, `elements/details/`) -----------------

  /** Whether a dialog is shown, or a `<details>` unfolded. */
  get open(): boolean {
    return this.hasAttribute('open');
  }

  set open(open: boolean) {
    this.toggleAttribute('open', open);
  }

  /** What a dialog was closed with. */
  get returnValue(): string {
    return this.modal?.returnValue ?? '';
  }

  set returnValue(value: string) {
    if (this.modal !== undefined) {
      this.modal.returnValue = String(value);
    }
  }

  showModal(): void {
    if (this.modal === undefined) {
      throw new TypeError(`auwla: <${this.localName}> is no <dialog>, so it cannot be opened.`);
    }
    this.modal.showModal();
  }

  /** The same here: a phone has no room for a dialog beside the page. */
  show(): void {
    this.showModal();
  }

  close(returnValue?: string): void {
    this.modal?.close(returnValue);
  }

  // ---- An `<img>` (`elements/image/`) ----------------------------------------------------------

  /** Where its picture or film is, as a whole address. Undefined for an element that shows none. */
  get src(): string | undefined {
    if (!SOURCED_TAGS.has(this.localName)) {
      return undefined;
    }
    const written = this.getAttribute('src');
    return written === null ? '' : wholeAddress(written);
  }

  set src(address: unknown) {
    this.setAttribute('src', String(address));
  }

  /** Whether a picture has loaded, or could not. Undefined for any other element, as are those below. */
  get complete(): boolean | undefined {
    return this.picture?.loading.complete;
  }

  /** The size of the picture itself in pixels, or 0 while nobody knows it. */
  get naturalWidth(): number | undefined {
    return this.picture === undefined ? undefined : this.picture.loading.natural?.width ?? 0;
  }

  get naturalHeight(): number | undefined {
    return this.picture === undefined ? undefined : this.picture.loading.natural?.height ?? 0;
  }

  /** Wait until the picture can be drawn on a canvas. */
  decode(): Promise<void> {
    return this.picture?.loading.decode() ?? Promise.reject(new TypeError(`auwla: <${this.localName}> has no picture to wait for.`));
  }

  get onload(): (() => void) | null {
    return this.picture?.loading.handler('load') ?? null;
  }

  set onload(handler: unknown) {
    this.picture?.loading.setHandler('load', handler);
  }

  get onerror(): (() => void) | null {
    return this.picture?.loading.handler('error') ?? null;
  }

  set onerror(handler: unknown) {
    this.picture?.loading.setHandler('error', handler);
  }

  // ---- A `<canvas>` (`elements/canvas/`) -------------------------------------------------------

  /** How many pixels a canvas has across, or how wide a picture is. Undefined for any other element, as on the web. */
  get width(): number | undefined {
    return this.canvas?.width ?? this.pictureSide('width');
  }

  set width(width: unknown) {
    this.setAttribute('width', String(width));
  }

  get height(): number | undefined {
    return this.canvas?.height ?? this.pictureSide('height');
  }

  set height(height: unknown) {
    this.setAttribute('height', String(height));
  }

  /** How large a picture is shown. One that is on no page is as large as its attribute says, or as it is itself. */
  private pictureSide(side: 'width' | 'height'): number | undefined {
    if (this.picture === undefined) {
      return undefined;
    }
    if (this.node.isConnected) {
      return side === 'width' ? this.offsetWidth : this.offsetHeight;
    }
    const said = Number.parseInt(this.getAttribute(side) ?? '', 10);
    return Number.isNaN(said) ? this.picture.loading.natural?.[side] ?? 0 : said;
  }

  getContext(kind: '2d', attributes?: unknown): CanvasRenderingContext2D | null;
  getContext(kind: string, attributes?: unknown): object | null;
  getContext(kind: string, attributes?: unknown): object | null {
    return this.canvas?.getContext(kind, attributes) ?? null;
  }

  toDataURL(type?: string, quality?: number): string {
    // As a browser gives it for a canvas without a pixel.
    return this.canvas?.toDataURL(type, quality) ?? 'data:,';
  }

  toBlob(give: (blob: Blob | null) => void, type?: string, quality?: number): void {
    this.canvas?.toBlob(give as never, type, quality);
  }

  // ---- A film or a sound (`elements/video/`) ---------------------------------------------------

  play(): Promise<void> {
    this.player?.play();
    return Promise.resolve();
  }

  pause(): void {
    this.player?.pause();
  }

  get paused(): boolean {
    return this.player?.paused ?? true;
  }

  get ended(): boolean {
    return this.player?.ended ?? false;
  }

  get duration(): number {
    return this.player?.duration ?? Number.NaN;
  }

  get currentTime(): number {
    return this.player?.currentTime ?? 0;
  }

  set currentTime(seconds: number) {
    if (this.player !== undefined) {
      this.player.currentTime = seconds;
    }
  }

  get playbackRate(): number {
    return this.player?.playbackRate ?? 1;
  }

  set playbackRate(speed: number) {
    if (this.player !== undefined) {
      this.player.playbackRate = speed;
    }
  }

  get muted(): boolean {
    return this.node.hasAttribute('muted');
  }

  set muted(is: boolean) {
    this.node.toggleAttribute('muted', Boolean(is));
  }

  get controls(): boolean {
    return this.node.hasAttribute('controls');
  }

  set controls(is: unknown) {
    this.node.toggleAttribute('controls', Boolean(is));
  }

  get loop(): boolean {
    return this.node.hasAttribute('loop');
  }

  set loop(is: boolean) {
    this.node.toggleAttribute('loop', Boolean(is));
  }

  get autoplay(): boolean {
    return this.node.hasAttribute('autoplay');
  }

  set autoplay(is: boolean) {
    this.node.toggleAttribute('autoplay', Boolean(is));
  }

  // ---- What scrolls (`scrolling.ts`) -----------------------------------------------------------

  /** How far it has scrolled down. */
  get scrollTop(): number {
    return this.scrolling?.readPlace('top') ?? 0;
  }

  /** Scroll to this far down. Past its end, it stops at the end. */
  set scrollTop(top: number) {
    this.scrollTo({ top });
  }

  /** How far one that scrolls across has. */
  get scrollLeft(): number {
    return this.scrolling?.readPlace('left') ?? 0;
  }

  set scrollLeft(left: number) {
    this.scrollTo({ left });
  }

  scrollTo(across?: number | ScrollOptions, down?: number): void {
    scrollingOf(this.node).to(scrollOptions(across, down));
  }

  scroll(across?: number | ScrollOptions, down?: number): void {
    this.scrollTo(across, down);
  }

  /** Scroll on by so much. */
  scrollBy(across?: number | ScrollOptions, down?: number): void {
    scrollingOf(this.node).by(scrollOptions(across, down));
  }

  scrollIntoView(options: IntoViewOptions = true): void {
    scrollIntoView(this.node, options);
  }

  /**
   * The height of its content, as its last `scroll` event said, or as an HTML element's was laid out.
   *
   * Lynx does not say how tall what is typed in a `<textarea>` is, so there it is no number. A script that has a field
   * grow (`field.style.height = 'auto'`, then `field.scrollHeight` in pixels) then sets a height that is none, which
   * changes nothing, and `auto` stays: Lynx's own way to have the field grow.
   */
  get scrollHeight(): number {
    if (this.localName === 'textarea') {
      return NaN;
    }
    return scrollHeightOf(this.node);
  }

  get scrollWidth(): number {
    return this.scrolling?.contentWidth ?? 0;
  }

  /** The height it shows of its content at once, as its last layout gave it. Any other element is asked for its own. */
  get clientHeight(): number {
    return this.scrolling?.shownHeight || super.clientHeight;
  }
}
