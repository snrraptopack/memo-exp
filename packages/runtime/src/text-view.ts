/**
 * Text views: a server program that writes its HTML as it evaluates (`wiki5/text.md`).
 *
 * A view (`view.ts`) keeps what each site shows, so that an update can change one of them later. A
 * page that is sent once it is complete reads none of that: it needs each component's HTML, once,
 * after its data came. So the compiler gives every component a second program for such a page
 * (`compiler/src/core/emit/text.ts`): the same setup, and then one function that evaluates every
 * site and returns the HTML. Nothing is subscribed, compared or disposed per site.
 *
 * A text view is evaluated again, whole, only when what it wrote could be out of date: it waited
 * for data (`open`), its props changed, or something was written while the page rendered
 * (`TextPage.clock`). Evaluating again keeps every instance: its state, its children and its rows.
 *
 * The HTML is the same as the view's, creation numbers included, so a browser adopts it the same
 * way. `compiler/tests/delivery/views.test.ts` compares the two for every compiler case.
 */
import type { Creations } from './adoption';
import { createBuildScope, type BuildFrame, type BuildScope } from './build-scope';
import { cleanupOwners } from './cleanup';
import { bindEventPipes, createPropsCell, disposeEventPipes, sameProps, type EventPipeHandle, type PropsCell } from './components';
import { buildInScope, reserveIn, type CreationScope } from './creation-scope';
import { pageStyles } from './content-region';
import { patchDomProps } from './dom-props';
import {
  endUnregistered, getActiveApplicationRuntime, type ApplicationRuntime, type Entity, type PreparationDependency,
  type RenderPreparationOwner,
} from './kernel';
import { identityOf, type Identity } from './list-index';
import { readListLength } from './list-values';
import type { TemplateNode } from './markup';
import { mutatedSince, mutationTime } from './mutation';
import { isPageContent, type PageContent } from './page-content';
import { toPresentationError } from './presentation-error';
import type { CapturedRender } from './render-capture';
import {
  capturedRender, presentationOf, type RenderEntry, type RenderOwner, type RenderProgram, type SuspendedContent,
} from './render-value';
import { setSelectValue } from './setters';
import { FlatRenderList, printsFromValues, ViewRegion } from './view-region';
import type { WriteBatch } from './write-batch';
import { advanceWriteEpoch } from './write-epoch';

// ---------------------------------------------------------------------------------------------
// What the compiler and the server give
// ---------------------------------------------------------------------------------------------

/**
 * A template as a text program describes it. `cuts` says what each of its nodes is to the program,
 * one character per node in document order: `.` constant, `t` a text or child, `c` a conditional,
 * `o` an element whose start tag is written, `h` one whose children can be replaced as well.
 */
export interface TextTemplate {
  readonly roots: readonly TemplateNode[];
  readonly cuts: string;
  /** Fragments the browser's program makes after its clone, each a number (`ViewTemplate`). */
  readonly fragments: number;
  html: TextPlan | null;
  svg: TextPlan | null;
}

export function createTextTemplate(roots: readonly TemplateNode[], cuts: string, fragments = 0): TextTemplate {
  return { roots, cuts, fragments, html: null, svg: null };
}

/** A record of an element, as a text program writes its start tag (`server/src/element-record.ts`). */
export interface TextElement extends Element {
  openTag(markers: boolean): string;
  readonly childrenReplaced: boolean;
  childrenHtml(markers: boolean, initialTexts: boolean): string;
}

/** One template's constant HTML between the places its program writes (`server/src/text-plan.ts`). */
export interface TextPlan {
  readonly statics: readonly string[];
  /** What follows the view's number at each root: `''`, or `.1` of several, `^` for a made wrapper. */
  readonly roots: readonly string[];
  /** A fresh record of the element at hole `k`, which the browser's setters write. */
  element(k: number): TextElement;
  /** The start tag of an element whose only attribute is a class, with the HTML after it. */
  classTag(k: number, value: unknown, nextStatic: number): string;
  /** The namespace content at hole `k` is created in (`ServerView.n`). */
  n(k: number, inherited: 'html' | 'svg' | undefined): 'html' | 'svg';
}

/** How the server's document prints what a text view shows (`server/src/text-plan.ts`). */
export interface TextPrinter {
  plan(template: TextTemplate, namespace: 'html' | 'svg'): TextPlan;
  text(value: unknown): string;
  /** What a region prints before its end text. */
  region(region: ViewRegion, markers: boolean): string;
  row(captured: CapturedRender, id: string | undefined, namespace: 'html' | 'svg', markers: boolean): string;
  flatRows(rows: FlatRenderList, scope: string | undefined, namespace: 'html' | 'svg', markers: boolean): string;
  range(label: string, openId: string | undefined, closeId: string | undefined, html: string, markers: boolean): string;
  /** A `<select>`'s options, the one its value names selected. */
  options(select: TextElement, html: string): string;
  /** A `<script>`'s or `<style>`'s text, and the text of HTML shown in one. */
  raw(tag: string, text: string): string;
  textOf(html: string): string;
  /** The elements at the top of written HTML, for `<head>` in a component. */
  elements(html: string): Element[];
}

/** A program that prints: makes what it keeps, and returns its printer of the captured values. */
export type TextProgram = (view: TextView) => (values: readonly unknown[]) => string;

/**
 * Markup that keeps nothing: one element whose sites show texts and write attributes. Its printer
 * gives null when a value turns out to be an object, which may be markup or a list; the value's
 * `TextProgram` then shows it from the same captured values. The caller writes the root's number.
 */
export interface FlatProgram {
  readonly template: TextTemplate;
  readonly svg: boolean;
  /** How many of its sites take a number, as each that may show markup does (`leaf`). */
  readonly sites: number;
  print(plan: TextPlan, view: TextView): (values: readonly unknown[], offset: number) => string | null;
}

/** The same for a row of a compiled row list, which reads its item where the list is written. */
interface FlatRow {
  readonly template: TextTemplate;
  readonly svg: boolean;
  print(plan: TextPlan): (item: any, index: number) => string | null;
}

// ---------------------------------------------------------------------------------------------
// A page
// ---------------------------------------------------------------------------------------------

/** A page being written as text, on its application runtime (`KernelState.text`). */
export interface TextPage {
  readonly printer: TextPrinter;
  readonly markers: boolean;
  readonly state: ApplicationRuntime['state'];
  /** What numbers the page's creations, when it is written with markers. */
  creations: Creations | undefined;
  /** Counts the times data settled: an open view is evaluated again once per round. */
  round: number;
  /** Counts the open views printed so far, so an enclosing view hears of one inside it. */
  opened: number;
  /** Counts the page's writes: what was written before one may be out of date. */
  clock: number;
  /** Collects what suspended content reads, while it is evaluated (`SuspendEntry`). */
  reads: ContentReads | null;
  /** Every view printed now is evaluated again, so `reads` hears of all it shows. */
  again: boolean;
}

/** Writes the page of `runtime` as text from here on. */
export function openTextPage(
  runtime: ApplicationRuntime, printer: TextPrinter, markers: boolean, creations: Creations | undefined,
): TextPage {
  const { state } = runtime;
  return state.text = { printer, markers, state, creations, round: 0, opened: 0, clock: 0, reads: null, again: false };
}

/** The root component as a text view, or null when the component has no text program. */
export function mountTextRoot(page: TextPage, component: Function, id: string, cell = createPropsCell({})): TextView | null {
  if (!textComponents.has(component)) return null;
  const view = new ComponentView(id, null, page, undefined);
  view.mount(component as unknown as TextComponent, cell);
  return view;
}

/** Ends a page's text views: `root`, and what a component that failed in its setup had registered. */
export function endTextPage(root: TextView | null): void {
  // With no cleanup to run, nothing in the page has to hear that it is over.
  if (cleanupOwners().length === 0) {
    root?.release();
    return;
  }
  const errors: unknown[] = [];
  root?.finish(errors);
  const { registry } = getActiveApplicationRuntime().state;
  // A registered owner is an ordinary component's, which the runtime ends.
  for (const id of cleanupOwners()) if (!registry.has(id)) endOwner(id, errors);
  throwAll(errors);
}

function endOwner(id: string, errors: unknown[]): void {
  try {
    endUnregistered(id);
  } catch (error) {
    errors.push(error);
  }
}

function throwAll(errors: readonly unknown[]): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `auwla: ${errors.length} cleanups failed`);
}

// ---------------------------------------------------------------------------------------------
// What a value mounts
// ---------------------------------------------------------------------------------------------

/** A compiled component given a view in place of its id runs its text program into it. */
type TextComponent = (view: ComponentView, parent: null, cell: PropsCell) => void;

const textComponents = new WeakSet<Function>();

/** Marks a compiled component that has a text program (`compiler/src/core/emit/dom.ts`). */
export function defineText<T extends Function>(component: T): T {
  textComponents.add(component);
  return component;
}

/** What a region or another view shows as a text view. */
export interface TextEntry extends RenderEntry {
  readonly view: TextView;
}

/**
 * Runs `build`, whose own creations take the numbers in `taken` first: a value that needed no view
 * took them, and now it shows markup. What it mounts inside a site is numbered under the site.
 */
function withNumbers(page: TextPage, taken: readonly string[], build: () => void): void {
  const creations = page.creations!;
  let used = 0;
  const using = <T>(next: Creations, run: () => T): T => {
    const before = page.creations;
    page.creations = next;
    try {
      return run();
    } finally {
      page.creations = before;
    }
  };
  const replayed: Creations = {
    cloned: true,
    next: () => used < taken.length ? taken[used++]! : creations.next(),
    within: (scope, inner) => using(creations, () => creations.within(scope, inner)),
  };
  using(replayed, build);
}

/** Whether a text view can show a program's value: one the compiler made, a component or an element. */
function isTextProgram(program: RenderProgram): boolean {
  return program.text !== undefined || program.host !== undefined || program.native !== undefined
    || program.suspends !== undefined || program.head !== undefined
    || (program.component !== undefined && textComponents.has(program.component));
}

/**
 * Mounts `program` as a text view, or returns null when the page is not written as text, what is
 * mounted now is prepared off the page first (`prepared-region.ts`), or the program cannot be: then
 * the caller mounts it as ever.
 */
export function mountText(program: RenderProgram, values: readonly unknown[], owner: RenderOwner): TextEntry | null {
  const page = getActiveApplicationRuntime().state.text;
  return page === undefined || owner.entity?.preparation !== undefined ? null : mountIn(page, program, values, owner);
}

function mountIn(page: TextPage, program: RenderProgram, values: readonly unknown[], owner: RenderOwner): TextEntry | null {
  // Content an ordinary mount prepares off the page (`prepared-region.ts`) follows what it reads.
  if (page.state.preparation !== undefined && page.state.preparation !== page.reads) return null;
  if (program.text !== undefined) return new ProgramEntry(program.text, values, owner, page);
  if (program.component !== undefined) {
    return textComponents.has(program.component)
      ? new ComponentEntry(program.component as unknown as TextComponent, values, owner, page) : null;
  }
  if (program.host !== undefined) return new HostEntry(program.host, program.attributes ?? propsObject, values, owner, page);
  if (program.native !== undefined) return new NativeEntry(program.native, values, owner, page);
  if (program.suspends !== undefined) return new SuspendEntry(program.suspends, values, owner, page);
  return program.head === undefined ? null : new HeadEntry(program.head, values, owner, page);
}

/** A stored JSX value's, or a leaf component's: its program prints the values each evaluation captures. */
class ProgramEntry implements TextEntry {
  readonly view: TextView;
  private print!: (values: readonly unknown[]) => string;

  constructor(program: TextProgram, private values: readonly unknown[], owner: RenderOwner, page: TextPage) {
    const view = this.view = new TextView(owner, page);
    view.evaluate(() => {
      this.print = program(view);
      view.again = () => { view.html = this.print(this.values); };
      view.again();
    });
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  update(values: readonly unknown[]): void {
    if (!sameValues(values, this.values)) this.view.runAgain();
    this.values = values;
    this.view.refresh();
  }

  dispose(): void {
    this.view.dispose();
  }
}

/** A component call's: its props go through a cell, as an ordinary component's do. */
class ComponentEntry implements TextEntry {
  readonly view: ComponentView;
  private readonly cell: PropsCell;

  constructor(component: TextComponent, values: readonly unknown[], owner: RenderOwner, page: TextPage) {
    const cell = this.cell = createPropsCell(propsOf(values), values[1] as readonly unknown[] | undefined, values[2]);
    const view = this.view = new ComponentView(childId(owner), owner.entity?.id ?? null, page, owner.namespace);
    view.mount(component, cell);
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  update(values: readonly unknown[]): void {
    const props = propsOf(values);
    const args = values[1] as readonly unknown[] | undefined;
    // As the ordinary entry: the same fields keep the object the child holds, which may be edited.
    if (args === undefined && sameProps(this.cell.value, props)) this.view.receive(this.cell, this.cell.value);
    else this.view.receive(this.cell, props, args);
  }

  dispose(): void {
    this.view.dispose();
  }
}

/** A native element whose tag or attributes are only known when it renders (`hostProgram`). */
class HostEntry implements TextEntry {
  readonly view: TextView;
  private props: Record<string, unknown>;

  constructor(
    private readonly tag: string, private readonly read: (values: readonly unknown[]) => Record<string, unknown>,
    values: readonly unknown[], owner: RenderOwner, page: TextPage,
  ) {
    this.props = read(values);
    const namespace = owner.namespace === 'svg' || tag === 'svg' ? 'svg' : 'html';
    const view = this.view = new TextView(ownerIn(owner, namespace), page);
    view.evaluate(() => {
      let template = hostTemplates.get(tag);
      if (template === undefined) hostTemplates.set(tag, template = createTextTemplate([[tag, 0, '']], 'ht'));
      const plan = view.plan(template);
      view.again = () => this.print(plan);
      view.again();
    });
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  private print(plan: TextPlan): void {
    const { view, tag } = this;
    const { children, ...attributes } = this.props;
    const element = plan.element(0);
    patchDomProps(element, attributes);
    const lower = tag.toLowerCase();
    const raw = lower === 'script' || lower === 'style';
    const inner = raw ? view.raw(lower, view.rawShow(1, children, false)) : view.show(1, children, false);
    if (tag === 'select' && Object.hasOwn(attributes, 'value')) {
      setSelectValue(element as unknown as HTMLSelectElement, attributes.value);
    }
    const body = lower === 'select' ? view.select(element, inner) : view.content(element, inner);
    view.html = view.mark(0) + element.openTag(view.markers) + body + plan.statics.at(-1)!;
  }

  update(values: readonly unknown[]): void {
    this.props = this.read(values);
    this.view.refresh();
  }

  dispose(): void {
    this.view.dispose();
  }
}

/** An ordinary function's, called again for every evaluation (`nativeComponentProgram`). */
class NativeEntry implements TextEntry {
  readonly view: ComponentView;
  private pipes: Map<string, EventPipeHandle> | null = null;

  constructor(component: Function, private values: readonly unknown[], owner: RenderOwner, page: TextPage) {
    this.view = new ComponentView(childId(owner), owner.entity?.id ?? null, page, owner.namespace);
    this.view.mountValue(() => {
      const args = this.values[1] as readonly unknown[] | undefined;
      const bound = bindEventPipes(this.pipes, this.values[0], args !== undefined);
      this.pipes = bound.pipes;
      return Reflect.apply(component, undefined, args ?? [bound.props]);
    });
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  update(values: readonly unknown[]): void {
    this.values = values;
    this.view.refresh();
  }

  dispose(): void {
    disposeEventPipes(this.pipes);
    this.view.dispose();
  }
}

/** A `<head>` block's: nothing where it is written, and its tags for the page's head (`head.ts`). */
class HeadEntry implements TextEntry {
  readonly view: HeadView;

  constructor(add: NonNullable<RenderProgram['head']>, private values: readonly unknown[], owner: RenderOwner, page: TextPage) {
    const view = this.view = new HeadView(owner, page);
    const { tags } = view;
    view.evaluate(() => {
      tags.evaluate(() => {
        tags.textRoot(true);
        tags.again = () => { tags.html = tags.root(0, this.values[0], false, 0); };
        tags.again();
      });
      view.again = () => tags.refresh();
    });
    view.away = add(tags, owner);
  }

  get nodes(): Node[] {
    return [];
  }

  update(values: readonly unknown[]): void {
    this.values = values;
    this.view.refresh();
  }

  dispose(): void {
    this.view.dispose();
  }
}

/** What suspended content reads during one evaluation. Nothing on such a page is activated later. */
class ContentReads implements RenderPreparationOwner {
  readonly found = new Map<object, PreparationDependency>();

  consume(read: PreparationDependency): void {
    this.found.set(read.key, read);
  }

  collect<T>(_owner: string, render: () => T): T {
    return render();
  }

  attach(): void {}
  releaseRead(): void {}

  deferRef(): () => void {
    return nothing;
  }
}

interface ContentPolicy {
  readonly pending?: unknown;
  readonly error?: (failure: { error: unknown; retry: () => Promise<void> }) => unknown;
}

/**
 * Suspended content (`Group`, `suspend`): the policy's pending UI until every request the content
 * reads has its data, its error UI once one fails, and otherwise the content. It decides as
 * `createPreparedRegion` does, and takes the same numbers. While the content is not shown, all of it
 * is evaluated again each round, which finds what it reads then, so nothing follows a request.
 */
class SuspendEntry implements TextEntry {
  readonly view: TextView;
  private readonly id: string;
  private readonly openId: string | undefined;
  private readonly closeId: string | undefined;
  /** Inside content still being prepared, which waits for this content's requests itself. */
  private readonly nested: boolean;
  private state: 'waiting' | 'shown' | 'crashed' = 'waiting';
  private content: ComponentView | null = null;
  /** The pending or error UI, and the failure an error UI shows. */
  private fallback: ComponentView | null = null;
  private failure: unknown = NOT_FAILED;
  private inputs: readonly unknown[] = NO_VALUES;
  private looked = 0;

  constructor(
    private readonly suspends: SuspendedContent, private values: readonly unknown[],
    private readonly owner: RenderOwner, private readonly page: TextPage,
  ) {
    const { creations } = page;
    this.id = `${owner.id}/suspend${suspends.next()}`;
    this.nested = page.reads !== null;
    if (creations !== undefined) {
      // The browser's holder, then its two comments.
      creations.next();
      this.openId = creations.next();
      this.closeId = creations.next();
    }
    const view = this.view = new TextView(owner, page);
    this.inputsChanged();
    view.evaluate(() => {
      view.again = () => this.write();
      this.write();
    });
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  update(values: readonly unknown[]): void {
    this.values = values;
    this.view.refresh();
  }

  dispose(): void {
    this.view.dispose();
  }

  private write(): void {
    const { view, page } = this;
    const html = this.nested || this.state === 'shown' ? this.shown() : this.prepared();
    view.html = page.printer.range(`aw:g:${this.suspends.site}`, this.openId, this.closeId, html, page.markers);
  }

  /** The content where it is, evaluated with what it reads now. */
  private shown(): string {
    try {
      return this.evaluated().html;
    } catch (cause) {
      if (this.nested) throw cause;
      return this.crashed(cause);
    }
  }

  private evaluated(): ComponentView {
    if (this.content === null) this.content = this.part('content', () => (this.values[0] as () => unknown)());
    else this.content.refresh();
    return this.content;
  }

  /** The content once nothing it reads waits, or what its policy shows until then. */
  private prepared(): string {
    if (this.state === 'crashed') {
      // It is made again only for other inputs: the same ones would crash it again.
      if (!this.inputsChanged()) return this.instead(this.failure);
      this.state = 'waiting';
    }
    const { page } = this;
    const { state } = page;
    const [around, again] = [state.preparation, page.again];
    const reads = page.reads = new ContentReads();
    state.preparation = reads;
    page.again = this.content !== null;
    // The browser makes the content in a fragment.
    if (this.content === null) page.creations?.next();
    try {
      this.evaluated();
    } catch (cause) {
      return this.crashed(cause);
    } finally {
      page.reads = null;
      state.preparation = around;
      page.again = again;
    }

    let waits = false;
    for (const read of reads.found.values()) {
      const { status, error } = read.snapshot();
      if (status === 'error') return this.instead(error);
      if (status === 'pending') waits = true;
    }
    if (!waits) {
      this.dropFallback();
      this.state = 'shown';
      return this.content!.html;
    }
    page.opened++;
    return this.instead(NOT_FAILED);
  }

  private crashed(cause: unknown): string {
    this.state = 'crashed';
    const { content } = this;
    this.content = null;
    content?.dispose();
    this.inputsChanged();
    return this.instead(cause);
  }

  /** The pending UI, or the error UI for `failure`. Without an error policy the render fails. */
  private instead(failure: unknown): string {
    const { pending, error } = this.policy;
    if (failure !== NOT_FAILED && error === undefined) throw failure;
    if (this.fallback !== null && Object.is(this.failure, failure)) {
      this.fallback.refresh();
      return this.fallback.html;
    }
    this.dropFallback();
    this.failure = failure;
    if (failure !== NOT_FAILED) {
      const retry = () => Promise.resolve();
      this.fallback = this.part('error', () => this.policy.error?.({ error: toPresentationError(failure), retry }));
    } else if (pending !== undefined) {
      this.fallback = this.part('pending', () => this.suspends.pending(this.policy.pending));
    }
    return this.fallback?.html ?? '';
  }

  private get policy(): ContentPolicy {
    return this.values[1] as ContentPolicy;
  }

  private dropFallback(): void {
    const { fallback } = this;
    this.fallback = null;
    this.failure = NOT_FAILED;
    fallback?.dispose();
  }

  /** One of the values it can show, in a view that owns what the value's own markup makes. */
  private part(kind: string, read: () => unknown): ComponentView {
    const { owner, suspends } = this;
    const view = new ComponentView(`${this.id}/${kind}${suspends.next()}`, this.id, this.page, owner.namespace);
    view.mountValue(read, suspends.own);
    this.view.holds(view);
    return view;
  }

  private inputsChanged(): boolean {
    const next = (this.values[2] as () => readonly unknown[])();
    const { inputs, looked } = this;
    this.inputs = next;
    this.looked = mutationTime();
    return next.length !== inputs.length
      || next.some((value, index) => !Object.is(value, inputs[index]) || mutatedSince(value, looked));
  }
}

const NOT_FAILED = Symbol();
const hostTemplates = new Map<string, TextTemplate>();

function propsObject([value]: readonly unknown[]): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

/** A component call's props: an object, or the one field a compact capture names (`createKeyedField`). */
function propsOf(values: readonly unknown[]): unknown {
  const mode = values[3];
  return typeof mode === 'string' ? { [mode]: values[0] } : values[0];
}

/** The next child's id, as an ordinary mount counts it (`components.ts`, `childId`). */
function childId(owner: RenderOwner): string {
  const entity = owner.entity!;
  const index = entity.childCount ?? 0;
  entity.childCount = index + 1;
  return `${owner.id}/c${index}`;
}

function ownerIn(owner: RenderOwner, namespace: 'html' | 'svg'): RenderOwner {
  return owner.namespace === namespace ? owner : { id: owner.id, batch: owner.batch, entity: owner.entity, namespace };
}

// ---------------------------------------------------------------------------------------------
// A view
// ---------------------------------------------------------------------------------------------

/** What one child site keeps between evaluations. */
class TextSlot {
  child: TextEntry | null = null;
  program: RenderProgram | null = null;
  key: unknown = undefined;
  /** A list's rows, once one of them holds an instance. */
  rows: TextRow[] | null = null;
  /** The number the next such row takes. */
  rowsMade = 0;
  /** A server page's content (`page-content.ts`): the page shown, while a later one still streams. */
  page: PageContent | null = null;
  /** Content written through records, as a view's: what only an ordinary mount shows. */
  region: ViewRegion | null = null;
  /** The last value that did not wait, which a pending policy can ask to keep. */
  ready: unknown = undefined;
  /** The numbers a leaf component took when it needed no view (`leaf`). */
  taken: string[] | null = null;
  /** What a leaf component showed that wrote state, for these props: it is not to run again. */
  wrote: { readonly values: readonly unknown[]; readonly html: string } | null = null;
  hasReady = false;

  /** `scope`: the number this site took, in the order the sites were first written. */
  constructor(readonly scope: CreationScope | undefined) {}
}

interface TextRow {
  readonly identity: Identity;
  readonly number: number;
  readonly program: RenderProgram | null;
  /** Null for a row that holds no instance. */
  readonly entry: TextEntry | null;
  /** What a row that is itself a list, a page or a value still waiting shows, as a child site does. */
  readonly slot?: TextSlot;
}

/** What a site gave, and the page's clock then; a site that wrote state never gives another (`WROTE`). */
interface SiteValue {
  readonly value: unknown;
  readonly clock: number;
}
const WROTE = -1;

/** A conditional: which branch it shows, and the numbers its two comments took. */
class TextCond {
  readonly openId: string | undefined;
  readonly closeId: string | undefined;
  readonly scope: CreationScope | undefined;
  current = -1;
  branch: TextView | null = null;

  constructor(creations: Creations | undefined) {
    if (creations === undefined) return;
    this.openId = creations.next();
    this.closeId = creations.next();
    this.scope = reserveIn(creations);
  }
}

/**
 * What a branch, a row, a stored JSX value or a component of a page written as text shows. It
 * answers what a region and the session ask of a server's node.
 */
export class TextView {
  /** What it wrote last. */
  html = '';
  /** Evaluates every site again and writes `html`. */
  again: () => void = nothing;

  /** Something in it waited for data, or can change by itself: evaluated again each round. */
  protected open = false;
  /** Its own state or props changed since it was written. */
  protected stale = false;
  /** Whether a write came between this evaluation and the last, so what it holds may be edited. */
  protected edited = false;
  protected clock = 0;
  /** The page's count of open views when this evaluation began. */
  protected openedAt = 0;
  private round = 0;
  private number: string | undefined = undefined;
  private owned: TextPlan | null = null;
  private slots: (TextSlot | undefined)[] | null = null;
  private conds: (TextCond | undefined)[] | null = null;
  private fused: (ViewRegion[] | undefined)[] | null = null;
  /** Views its entry shows itself (`SuspendEntry`), to end with it. */
  private held: Set<TextView> | null = null;
  protected ended = false;
  /** What sites that call something gave, by their number (`keep`). */
  private values: (SiteValue | undefined)[] | null = null;
  /** The component's props these were given for. */
  private valuesFor = 0;
  /** The page's count of open views when the site evaluated now began. */
  private openedBefore = 0;
  /** The value `kept` found. */
  was: any = undefined;
  /** The end text of the site placed last, as written. */
  private tail = '';

  constructor(
    /** What its children mount with: the component around it. A component is its own. */
    protected owner: RenderOwner,
    protected readonly page: TextPage,
  ) {}

  get markers(): boolean {
    return this.page.markers;
  }

  /** Runs `write` as one evaluation, noting what would make it out of date. */
  evaluate(write: () => void): void {
    const { page } = this;
    const { opened, clock } = page;
    this.edited = this.clock !== clock;
    this.stale = false;
    this.open = false;
    this.round = page.round;
    this.clock = clock;
    this.openedAt = opened;
    write();
    if (page.opened !== opened) this.open = true;
    if (this.open) page.opened++;
  }

  refresh(): void {
    this.evaluate(this.again);
  }

  toString(): string {
    const { page } = this;
    if (this.stale || page.again || (this.open && this.round !== page.round) || this.clock !== page.clock) this.refresh();
    else if (this.open) page.opened++;
    return this.html;
  }

  /** Whether nothing was written since it was: it waits for nothing but data. */
  get settled(): boolean {
    return !this.stale && this.clock === this.page.clock;
  }

  // Sites that call something ----------------------------------------------------------------

  /** The page's clock, read before such a site is evaluated (`keep`). */
  get now(): number {
    this.openedBefore = this.page.opened;
    return this.page.clock;
  }

  /**
   * Whether site `n` has nothing new to give: for the same props, it wrote state when it was
   * evaluated, or nothing it can read has changed since. As in a browser, a call does not run again
   * because the component does (`wiki/compiler/output.md`, "Unknown calls").
   */
  kept(n: number): boolean {
    const { values } = this;
    if (values === null) return false;
    if (this.valuesFor !== this.propsTurn) {
      this.values = null;
      return false;
    }
    const known = values[n];
    if (known === undefined || (known.clock !== WROTE && known.clock !== this.page.clock)) return false;
    this.was = known.value;
    return true;
  }

  /**
   * Keeps what site `n` gave, unless it waits for data, or the component's own setup does. `selects`:
   * it is a conditional's choice, which can hold a value that waits, so only a write keeps it.
   */
  keep<T>(n: number, before: number, value: T, selects = false): T {
    const { page } = this;
    const wrote = page.clock !== before;
    if (wrote || (!selects && page.opened === this.openedBefore && !this.setupWaits && presentationOf(value) === undefined)) {
      this.valuesFor = this.propsTurn;
      (this.values ??= [])[n] = { value, clock: wrote ? WROTE : before };
    }
    return value;
  }

  /** Lets every site run again: what it reads is another value now. */
  runAgain(): void {
    this.values = null;
  }

  private get setupWaits(): boolean {
    const { entity } = this.owner;
    return !(entity instanceof ComponentView) || entity.waited;
  }

  private get propsTurn(): number {
    const { entity } = this.owner;
    return entity instanceof ComponentView ? entity.received : 0;
  }

  // Its own numbers --------------------------------------------------------------------------

  /** Clones `template`: takes its numbers, as `cloneView` does, and gives its constant HTML. */
  plan(template: TextTemplate, svg = false): TextPlan {
    const { creations, printer } = this.page;
    if (creations !== undefined) {
      creations.cloned = true;
      this.number = creations.next();
      for (let fragment = 0; fragment < template.fragments; fragment++) creations.next();
    }
    return this.owned = printer.plan(template, svg ? 'svg' : this.owner.namespace ?? 'html');
  }

  /** A component that renders nothing: it takes the number of the browser's empty fragment (`emptyView`). */
  none(): void {
    this.page.creations?.next();
  }

  /** A text and nothing else. The browser's program makes it before its fragment, or after (`cloneTextView`). */
  textRoot(fragmentFirst: boolean): void {
    const { creations } = this.page;
    if (creations !== undefined) {
      if (fragmentFirst) creations.next();
      this.number = creations.next();
      if (!fragmentFirst) creations.next();
    }
    this.owned = TEXT_ROOT;
  }

  /** The number in front of root `index`. */
  mark(index: number): string {
    return this.number === undefined ? '' : `<!--[${this.number}${this.owned!.roots[index]!}-->`;
  }

  /** The end text of root `index`, which carries its number. */
  end(written: string, index: number): string {
    if (this.number === undefined) return written;
    const suffix = this.owned!.roots[index]!;
    return written === '' ? `<!--[${this.number}${suffix}/-->` : `<!--[${this.number}${suffix}-->${written}`;
  }

  // Texts and elements -----------------------------------------------------------------------

  /** A text site's value, which can only be a primitive. */
  text(value: unknown): string {
    return this.page.printer.text(value);
  }

  /** The text of written HTML, for a branch or a child inside a `<script>` or `<style>`. */
  plain(html: string): string {
    return this.page.printer.textOf(html);
  }

  raw(tag: string, text: string): string {
    return this.page.printer.raw(tag, text);
  }

  /** An element's children: what its record holds in their place, or `inner` and what was appended. */
  content(element: TextElement, inner: string): string {
    if (element.innerHTML !== undefined) return element.innerHTML;
    if (element.childrenReplaced) return element.childrenHtml(this.markers, false);
    return inner + element.childrenHtml(this.markers, false);
  }

  select(element: TextElement, inner: string): string {
    if (element.innerHTML !== undefined || element.childrenReplaced) return this.content(element, inner);
    return this.page.printer.options(element, inner) + element.childrenHtml(this.markers, false);
  }

  // Children ---------------------------------------------------------------------------------

  /** What the child site at hole `k` shows. */
  show(k: number, value: unknown, indexed: boolean): string {
    const content = this.place(k, value, indexed);
    return content === '' ? this.tail : content + this.tail;
  }

  /** The same for a site that is the template's root `index`. */
  root(k: number, value: unknown, indexed: boolean, index: number): string {
    const content = this.place(k, value, indexed);
    return content + this.end(this.tail, index);
  }

  /** The text a child site shows inside a `<script>` or `<style>`, not escaped. */
  rawShow(k: number, value: unknown, indexed: boolean): string {
    return this.plain(this.show(k, value, indexed));
  }

  private slotAt(k: number): TextSlot {
    const slots = this.slots ??= [];
    const known = slots[k];
    if (known !== undefined) return known;
    const { creations } = this.page;
    return slots[k] = new TextSlot(creations === undefined ? undefined : reserveIn(creations));
  }

  /** The content before a child site's end text, which it leaves in `tail`. */
  private place(k: number, given: unknown, indexed: boolean): string {
    return this.placeIn(k, this.slotAt(k), given, indexed);
  }

  /** The same for a slot of its own: a row's, in a list at hole `k`. */
  private placeIn(k: number, slot: TextSlot, given: unknown, indexed: boolean): string {
    if (given === null || typeof given !== 'object') {
      slot.ready = given;
      slot.hasReady = true;
      return slot.region === null ? this.placeText(slot, given) : this.inRegion(k, slot, given, indexed);
    }

    let value: unknown = given;
    let captured = capturedRender(given);
    if (captured === undefined) {
      const presentation = presentationOf(given);
      if (presentation !== undefined) {
        this.open = true;
        value = presentation.retain && slot.hasReady ? slot.ready : presentation.shown;
        captured = value === null || typeof value !== 'object' ? undefined : capturedRender(value);
      }
    }
    if (value === given) {
      slot.ready = given;
      slot.hasReady = true;
    }
    if (slot.region !== null) return this.inRegion(k, slot, value, indexed);
    if (value === null || typeof value !== 'object') return this.placeText(slot, value);

    let html: string | null;
    let label: string;
    if (captured === undefined && isPageContent(value)) {
      label = PAGE;
      const { page } = slot;
      this.dropChild(slot);
      this.dropRows(slot);
      slot.page = page;
      html = this.placePage(slot, value);
    } else if (captured !== undefined) {
      label = VALUE;
      slot.page = null;
      this.dropRows(slot);
      html = this.placeValue(k, slot, captured);
    } else {
      label = LIST;
      this.dropChild(slot);
      html = this.placeRows(k, slot, value, indexed);
    }
    if (html === null) return this.inRegion(k, slot, value, indexed);
    this.tail = '';
    return this.page.markers ? label + html : html;
  }

  private placeText(slot: TextSlot, value: unknown): string {
    this.dropChild(slot);
    this.dropRows(slot);
    this.tail = this.page.printer.text(value);
    return '';
  }

  private dropChild(slot: TextSlot): void {
    slot.page = null;
    const { child } = slot;
    if (child === null) return;
    slot.child = null;
    slot.program = null;
    slot.key = undefined;
    child.dispose();
  }

  private dropRows(slot: TextSlot): void {
    const { rows } = slot;
    if (rows === null) return;
    slot.rows = null;
    for (const row of rows) dropRow(row);
  }

  /** A server page's HTML and styles, as `mountPage` writes them on a server. */
  private placePage(slot: TextSlot, next: PageContent): string {
    const { page: shown, scope } = slot;
    const follows = shown !== null && shown.progress !== undefined
      && next.id === shown.id && next.progress?.id === shown.progress.id;
    // A page still streaming its first content leaves the one before it in place.
    if (shown === null || follows || next.progress === undefined || next.progress.complete) slot.page = next;
    const page = slot.page!;
    const id = scope === undefined ? undefined : `${scope.id}v:0`;
    const mark = id === undefined ? '' : page.html === '' ? `<!--[${id}/-->` : `<!--[${id}-->`;
    return mark + page.html + pageStyles(page, this.page.state.environment.nonce);
  }

  private within(k: number): 'html' | 'svg' {
    return this.owned === null ? this.owner.namespace ?? 'html' : this.owned.n(k, this.owner.namespace);
  }

  /** A stored JSX value or a component call, or null when only an ordinary mount shows it. */
  private placeValue(k: number, slot: TextSlot, captured: CapturedRender): string | null {
    const { program, key, values } = captured;
    if (slot.child !== null) {
      if (slot.program === program && Object.is(slot.key, key)) {
        slot.child.update(values);
        return slot.child.view.toString();
      }
      this.dropChild(slot);
    }
    const { scope } = slot;
    const namespace = this.within(k);
    const written = this.withoutInstance(captured, scope === undefined ? undefined : `${scope.id}v:0`, namespace);
    if (written !== null) return written;

    const { page } = this;
    const owner = ownerIn(this.owner, namespace);
    const entry = scope === undefined ? mountIn(page, program, values, owner)
      : scope.creations.within(`${scope.id}v`, () => mountIn(page, program, values, owner));
    if (entry === null) return null;
    slot.child = entry;
    slot.program = program;
    slot.key = key;
    return entry.view.html;
  }

  /** A value's HTML when it needs no view of its own, numbered `id`; null when it does. */
  private withoutInstance(captured: CapturedRender, id: string | undefined, namespace: 'html' | 'svg'): string | null {
    const { page } = this;
    const { flat } = captured.program;
    if (flat !== undefined) {
      const plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
      const html = flat.print(plan, this)(captured.values, 0);
      if (html === null || id === undefined) return html;
      page.creations!.cloned = true;
      return `<!--[${id}${plan.roots[0]!}-->${html}`;
    }
    if (!printsFromValues(captured)) return null;
    if (id !== undefined) page.creations!.cloned = true;
    return page.printer.row(captured, id, namespace, page.markers);
  }

  /** An array's rows, or null for what is no array, or has a key whose conversion runs the program's code. */
  private placeRows(k: number, slot: TextSlot, list: object, indexed: boolean): string | null {
    const { page } = this;
    const { printer, markers } = page;
    const { scope } = slot;
    const namespace = this.within(k);

    const printed = FlatRenderList.of(list);
    if (printed !== undefined) {
      this.dropRows(slot);
      if (scope !== undefined && printed.count > 0) scope.creations.cloned = true;
      return printer.flatRows(printed, scope?.id, namespace, markers);
    }
    if (!Array.isArray(list)) return null;

    // Each item is read once, and all of them are known before the first is shown.
    const length = readListLength(list);
    const items: unknown[] = [];
    // Null for a text; undefined for what only a site can show: another list, a page, a value still waiting.
    const captures: (CapturedRender | null | undefined)[] = [];
    let places: number[] | null = null;
    for (let index = 0; index < length; index++) {
      if (!(index in list)) {
        // A hole shows nothing. The rows after it keep their place in the array as their identity.
        places ??= items.map((_item, at) => at);
        continue;
      }
      places?.push(index);
      const item: unknown = list[index];
      let captured: CapturedRender | null | undefined = null;
      if (item !== null && typeof item === 'object') {
        captured = capturedRender(item);
        const key = captured?.key ?? null;
        if (key !== null && (typeof key === 'object' || typeof key === 'function')) return null;
        if (captured !== undefined && !isTextProgram(captured.program)) captured = undefined;
      }
      items.push(item);
      captures.push(captured);
    }

    const open = markers ? VALUE : '';
    const kept = keptRows(slot.rows);
    // Rows without instances are numbered by their place, as a browser numbers a list it first
    // makes. Instances keep the number they were made with.
    if (kept === null) slot.rowsMade = 0;
    const owner = ownerIn(this.owner, namespace);
    const rows: TextRow[] = [];
    let instances = false;
    let html = '';
    let flat: FlatProgram | null = null;
    let print: ReturnType<FlatProgram['print']> | null = null;
    let mark = '';
    for (let at = 0; at < items.length; at++) {
      const captured = captures[at];
      const index = places === null ? at : places[at]!;
      if (captured === undefined) {
        const identity = identityOf(capturedRender(items[at])?.key, index);
        const before = kept?.get(identity)?.shift();
        if (before !== undefined && before.slot === undefined) dropRow(before);
        const number = before?.number ?? slot.rowsMade++;
        const place = before?.slot
          ?? new TextSlot(scope === undefined ? undefined : { creations: scope.creations, id: `${scope.id}r${number}` });
        const content = this.placeIn(k, place, items[at], indexed);
        html += content + this.tail;
        rows.push({ identity, number, program: null, entry: null, slot: place });
        instances = true;
        continue;
      }
      if (captured === null) {
        html += printer.text(items[at]);
        rows.push({ identity: identityOf(undefined, index), number: slot.rowsMade++, program: null, entry: null });
        continue;
      }
      const { program, values, key } = captured;
      const identity = identityOf(key, index);
      const before = kept?.get(identity)?.shift();
      if (before !== undefined && before.entry !== null && before.program === program) {
        before.entry.update(values);
        html += open + before.entry.view.toString();
        rows.push(before);
        instances = true;
        continue;
      }
      if (before !== undefined) dropRow(before);
      const number = before?.number ?? slot.rowsMade++;

      let written: string | null;
      if (program.flat !== undefined) {
        if (program.flat !== flat) {
          flat = program.flat;
          const plan = printer.plan(flat.template, flat.svg ? 'svg' : namespace);
          print = flat.print(plan, this);
          mark = `v:0${plan.roots[0]!}-->`;
        }
        written = print!(values, 0);
        if (written !== null && scope !== undefined) {
          scope.creations.cloned = true;
          written = `<!--[${scope.id}r${number}${mark}${written}`;
        }
      } else {
        written = this.withoutInstance(captured, scope === undefined ? undefined : `${scope.id}r${number}v:0`, namespace);
      }
      let entry: TextEntry | null = null;
      if (written === null) {
        entry = scope === undefined ? mountIn(page, program, values, owner)!
          : scope.creations.within(`${scope.id}r${number}v`, () => mountIn(page, program, values, owner)!);
        written = entry.view.html;
        instances = true;
      }
      html += open + written;
      rows.push({ identity, number, program, entry });
    }
    slot.rows = instances ? rows : null;
    dropKept(kept);
    return html;
  }

  /** What only an ordinary mount shows: as a view shows it, then printed. */
  private inRegion(k: number, slot: TextSlot, value: unknown, indexed: boolean): string {
    this.dropChild(slot);
    this.dropRows(slot);
    const region = slot.region ??= new ViewRegion(ownerIn(this.owner, this.within(k)), indexed, slot.scope, '');
    region.write(value);
    return this.regionHtml(region);
  }

  private regionHtml(region: ViewRegion): string {
    if (changesByItself(region)) this.open = true;
    const html = this.page.printer.region(region, this.page.markers);
    this.tail = this.text(region.text);
    return html;
  }

  /** Adjacent text and child sites sharing one text node (`viewFuse`), at root `index` or -1. */
  fuse(k: number, parts: readonly unknown[], index: number): string {
    let regions = this.fused?.[k];
    if (regions === undefined) {
      if (!parts.some((part) => part !== null && typeof part === 'object')) {
        let text = '';
        for (const part of parts) text += this.text(part);
        return index < 0 ? text : this.end(text, index);
      }
      const owner = ownerIn(this.owner, this.within(k));
      const { creations } = this.page;
      regions = parts.map(() => new ViewRegion(owner, true, creations === undefined ? undefined : reserveIn(creations), ''));
      (this.fused ??= [])[k] = regions;
    }
    for (let at = 0; at < regions.length; at++) {
      if (presentationOf(parts[at]) !== undefined) this.open = true;
      regions[at]!.write(parts[at]);
    }
    let html = '';
    for (let at = 0; at < regions.length; at++) {
      html += this.regionHtml(regions[at]!);
      html += at === 0 && index >= 0 ? this.end(this.tail, index) : this.tail;
    }
    return html;
  }

  /** A conditional at hole `k` showing branch `index` (`viewCond`). */
  cond(k: number, suffix: string, index: number, branches: readonly (TextProgram | null)[]): string {
    const { page, owner } = this;
    const cond = (this.conds ??= [])[k] ??= new TextCond(page.creations);
    if (index === cond.current) {
      cond.branch?.refresh();
    } else {
      cond.branch?.dispose();
      cond.branch = null;
      cond.current = index;
      const program = branches[index] ?? null;
      if (program !== null) cond.branch = buildInScope(cond.scope, `b${index}`, () => this.branch(program, k));
    }
    return page.printer.range(`aw:g:${owner.id}${suffix}`, cond.openId, cond.closeId, cond.branch?.html ?? '', page.markers);
  }

  /** A view of `program`, which reads what it shows from the scope it was made in. */
  private branch(program: TextProgram, k: number): TextView {
    const view = new TextView(ownerIn(this.owner, this.within(k)), this.page);
    view.evaluate(() => {
      const print = program(view);
      view.again = () => { view.html = print(NO_VALUES); };
      view.again();
    });
    return view;
  }

  /** A selector whose value waited for data shows its pending UI, and is asked again. */
  choice<T extends { readonly index: number; readonly value?: unknown }>(chosen: T): T {
    if (presentationOf(chosen.value) !== undefined) this.open = true;
    return chosen;
  }

  // Compiled lists and leaves ----------------------------------------------------------------

  /** A compiled row list at hole `k` whose rows never hold an instance: each is only its HTML. */
  flatList(k: number, flat: FlatRow): TextList {
    return this.list(k, null, null, null, flat);
  }

  /**
   * The rows of a compiled row list at hole `k` (`emitRowList`). `capture` gives a leaf component's
   * props from an item; without it a row's program takes the item and its index. A row its `flat`
   * program can write holds no instance; another is kept by its key.
   */
  list(
    k: number, key: RowKey | null, program: TextProgram | null, capture: RowCapture | null, flat: FlatRow | FlatProgram | null,
  ): TextList {
    let print: PrintRow | null = null;
    let suffix = '';
    // Rows that wrote state, such as an id each takes, are not to run again: `<li>{nextId()}</li>`.
    let fixed: string | null = null;
    return new TextList((given, from) => {
      const { page } = this;
      if (fixed !== null) return fixed;
      const { clock, opened } = page;
      const slot = this.slotAt(k);
      const { scope } = slot;
      const items = listOf(given, from);
      const namespace = this.within(k);
      const owner = ownerIn(this.owner, namespace);
      if (flat !== null && print === null) {
        const plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
        print = flat.print(plan, this) as PrintRow;
        suffix = `:0${plan.roots[0]!}-->`;
      }

      const kept = keptRows(slot.rows);
      const rows: TextRow[] = [];
      const head = scope === undefined ? '' : `<!--[${scope.id}r`;
      let html = '';
      const length = readListLength(items);
      for (let index = 0; index < length; index++) {
        if (!from && !(index in items)) continue;
        const item = items[index];
        const captured = capture === null ? null : capture(item, index);
        if (print !== null) {
          const written = captured === null ? print(item, index) : print(captured, 0);
          if (written !== null) {
            html += scope === undefined ? written : `${head}${index}${suffix}${written}`;
            if (scope !== undefined) scope.creations.cloned = true;
            continue;
          }
        }
        const identity = identityOf(key === null ? undefined : key(item, index), index);
        const values = captured ?? [item, index];
        let row = kept?.get(identity)?.shift();
        if (row === undefined) {
          const entry = buildInScope(scope, `r${index}`, () => new ProgramEntry(program!, values, owner, page));
          row = { identity, number: index, program: null, entry };
        } else {
          row.entry!.update(values);
        }
        html += row.entry!.view.html;
        rows.push(row);
      }
      slot.rows = rows.length > 0 ? rows : null;
      dropKept(kept);
      if (page.clock !== clock && page.opened === opened && rows.length === 0) fixed = html;
      return html;
    });
  }

  /** A leaf component in place of its placeholder, numbered among this view's own (`viewLeaf`). */
  leaf(k: number, program: TextProgram, flat: FlatProgram | null, values: readonly unknown[]): string {
    const { page } = this;
    const slot = (this.slots ??= [])[k] ??= new TextSlot(undefined);
    if (slot.child !== null) {
      slot.child.update(values);
      return slot.child.view.html;
    }
    const { wrote } = slot;
    if (wrote !== null && sameValues(wrote.values, values)) return wrote.html;
    const namespace = this.within(k);
    if (flat !== null) {
      const plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
      const { clock, creations } = page;
      const html = flat.print(plan, this)(values, 0);
      if (html !== null) {
        const shown = (written: string) => {
          if (page.clock !== clock) slot.wrote = { values, html: written };
          return written;
        };
        if (creations === undefined) return shown(html);
        if (slot.taken === null) {
          creations.cloned = true;
          slot.taken = [creations.next()];
          for (let site = 0; site < flat.sites; site++) slot.taken.push(creations.next());
        }
        return shown(`<!--[${slot.taken[0]!}${plan.roots[0]!}-->${html}`);
      }
    }
    const mount = () => slot.child = new ProgramEntry(program, values, ownerIn(this.owner, namespace), page);
    if (slot.taken === null) mount();
    else withNumbers(page, slot.taken, mount);
    return slot.child!.view.html;
  }

  /** Ends `view` with this one, unless it ended before. */
  holds(view: TextView): void {
    (this.held ??= new Set()).add(view);
  }

  // Ending -----------------------------------------------------------------------------------

  /** Ends what it shows, children before their owner. Each runs even when an earlier one throws. */
  dispose(): void {
    const errors: unknown[] = [];
    this.finish(errors);
    throwAll(errors);
  }

  finish(errors: unknown[]): void {
    const { slots, conds, fused, held } = this;
    if (this.ended) return;
    this.ended = true;
    this.release();
    if (slots !== null) {
      for (const slot of slots) if (slot !== undefined) endSlot(slot, errors);
    }
    if (conds !== null) for (const cond of conds) cond?.branch?.finish(errors);
    if (held !== null) for (const view of held) view.finish(errors);
    if (fused !== null) for (const regions of fused) if (regions !== undefined) for (const region of regions) endRegion(region, errors);
  }

  /**
   * Lets go of what it wrote. A finished page's objects can outlive it until the collector's next
   * full pass, as what an older object still points at does, and its HTML and rows are most of its
   * size: a page that kept them made every young collection take twice as long.
   */
  release(): void {
    this.html = '';
    this.again = nothing;
    this.slots = null;
    this.conds = null;
    this.fused = null;
    this.held = null;
    this.values = null;
  }

  // What a server's node answers --------------------------------------------------------------

  get textContent(): string {
    return this.plain(this.toString());
  }

  elements(): Element[] {
    return this.page.printer.elements(this.toString());
  }

  get nodeType(): number { return 1; }
  get parentNode(): null { return null; }
  get firstChild(): null { return null; }
  get lastChild(): null { return null; }
  get previousSibling(): null { return null; }
  get nextSibling(): null { return null; }
  appendChild<T>(child: T): T { return child; }
  insertBefore<T>(node: T): T { return node; }
  removeChild<T>(child: T): T { return child; }
  remove(): void {}
}

/** A `<head>` block's view, which writes nothing and ends the view of its tags. */
class HeadView extends TextView {
  readonly tags: TextView;
  /** Takes the block out of the page's head. */
  away: () => void = nothing;

  constructor(owner: RenderOwner, page: TextPage) {
    super(owner, page);
    this.tags = new TextView(owner, page);
  }

  override finish(errors: unknown[]): void {
    if (this.ended) return;
    super.finish(errors);
    this.away();
    this.tags.finish(errors);
  }
}

/** A component's text view: the entity its children are mounted under, and its writes. */
export class ComponentView extends TextView implements Entity, RenderOwner {
  children?: Set<string>;
  childCount = 0;
  preparation?: Entity['preparation'];

  readonly batch: TextWrites;
  /** Its own setup or derivations run: what they write is read by what it prints next. */
  building = false;
  /** Its parent gives it props: nothing else on the page read them. */
  private receiving = false;
  /** How often it was given different ones. */
  received = 0;
  /** Its setup or derivations read data that had not come, so its locals can change when it does. */
  waited = false;

  constructor(
    readonly id: string, readonly parent: string | null, page: TextPage, readonly namespace: 'html' | 'svg' | undefined,
  ) {
    super(NO_OWNER, page);
    this.owner = this;
    this.batch = new TextWrites(this);
  }

  get entity(): Entity {
    return this;
  }

  /** How deep it is, by which one `<head>` wins over another (`head.ts`). */
  get depth(): number {
    return this.id.split('/').length - 1;
  }

  /** The kernel's `Entity`: nothing schedules a text view. */
  render(): void {
    this.written();
  }

  /** Its state was written: it is out of date, and so may be what already read that state. */
  written(): void {
    if (this.building) return;
    this.stale = true;
    if (this.receiving) this.received++;
    else advanceWriteEpoch();
  }

  mount(component: TextComponent, cell: PropsCell): void {
    this.evaluate(() => {
      this.building = true;
      component(this, null, cell);
    });
  }

  /**
   * The component's setup (`openComponent`). It is not registered: nothing updates it by its id, and
   * the page ends its owner itself (`endTextPage`).
   */
  setup(again: () => void): readonly [ComponentView, WriteBatch, BuildScope, BuildFrame] {
    this.again = again;
    const scope = createBuildScope();
    return [this, this.batch, scope, scope.enterSetup(this)];
  }

  /** Shows the value `read` gives, read again for every evaluation, as an ordinary program's holder does. */
  mountValue(read: () => unknown, own?: (frame: BuildFrame, id: string) => void): void {
    const write = (frame: BuildFrame) => {
      own?.(frame, this.id);
      const value = read();
      this.write(() => this.root(0, value, false, 0));
      scope.leave(frame);
    };
    const scope = createBuildScope();
    this.evaluate(() => {
      this.building = true;
      this.textRoot(true);
      this.again = () => {
        this.building = true;
        write(scope.enter());
      };
      write(scope.enterSetup(this));
    });
  }

  /** What an update runs before it prints. Whether what it holds may have been edited (`emitTextComponent`). */
  begin(): boolean {
    this.building = true;
    return this.edited;
  }

  /** Prints: from here on a write of its state, from a child or a site, makes it out of date. */
  write(print: () => string): void {
    this.building = false;
    this.waited = this.page.opened !== this.openedAt;
    // What its own setup or derivations wrote, it is about to print.
    this.clock = this.page.clock;
    this.html = print();
  }

  /** A component with nothing to evaluate. */
  fixed(html: string): void {
    this.building = false;
    this.html = html;
  }

  receive(cell: PropsCell, props: unknown, args?: readonly unknown[]): void {
    this.receiving = true;
    try {
      if (args === undefined) cell.set(props);
      else cell.set(props, args);
    } finally {
      this.receiving = false;
    }
  }

  override finish(errors: unknown[]): void {
    if (this.ended) return;
    super.finish(errors);
    endOwner(this.id, errors);
  }
}

/** A component's writes, as its compiled code calls them (`write-batch.ts`). */
class TextWrites implements WriteBatch {
  private bound: (() => void) | undefined = undefined;

  constructor(private readonly view: ComponentView) {}

  /** Compiled code can hand it on, so it stays with its view. */
  get mark(): () => void {
    return this.bound ??= () => this.view.written();
  }

  beginMount(): void {}
  activate(): void {}
  flush(): void {}

  listener<T>(callback: T): T {
    return callback;
  }
}

/** A text and nothing else, which takes its place's namespace (`textRoot`). */
const TEXT_ROOT: TextPlan = {
  statics: ['', ''],
  roots: [''],
  element: () => { throw new Error('auwla: a text has no element; this is a compiler bug'); },
  classTag: () => '',
  n: (_k, inherited) => inherited ?? 'html',
};

/** The branch of a conditional that shows its selector's value (`valueBranch`). */
export function textBranch(read: () => unknown): TextProgram {
  return (view) => {
    view.textRoot(false);
    return () => view.root(0, read(), false, 0);
  };
}

const VALUE = '<!--aw:value-->';
const LIST = '<!--aw:list-->';
const PAGE = '<!--aw:page-->';
const NO_VALUES: readonly unknown[] = Object.freeze([]);
/** Stands in until a component is its own owner. */
const NO_OWNER: RenderOwner = Object.freeze({ id: '', batch: null, entity: undefined });

function nothing(): void {}

// ---------------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------------

type RowKey = (item: any, index: number) => unknown;
/** A leaf component's props, from the item its row shows. */
type RowCapture = (item: any, index: number) => readonly unknown[];
/** A `FlatRow`'s printer, of an item and its index, or a `FlatProgram`'s, of captured values from 0. */
type PrintRow = (first: any, second: number) => string | null;

/**
 * Stands where the ordinary program has its `RowList`: the site's own `map` call gives it the items
 * (`compiler/src/features/handlers/mutations.ts`), and the site shows `html`.
 */
class TextList {
  html = '';

  constructor(private readonly write: (items: unknown, from: boolean) => string) {}

  map(items: unknown): void {
    this.html = this.write(items, false);
  }

  from(items: unknown): void {
    this.html = this.write(items, true);
  }
}

/** The rows of the last evaluation by identity, in order; null when it kept none. */
function keptRows(rows: readonly TextRow[] | null): Map<Identity, TextRow[]> | null {
  if (rows === null) return null;
  const kept = new Map<Identity, TextRow[]>();
  for (const row of rows) {
    const same = kept.get(row.identity);
    if (same === undefined) kept.set(row.identity, [row]);
    else same.push(row);
  }
  return kept;
}

function dropKept(kept: Map<Identity, TextRow[]> | null): void {
  if (kept !== null) for (const left of kept.values()) for (const row of left) dropRow(row);
}

function dropRow(row: TextRow): void {
  row.entry?.dispose();
  if (row.slot === undefined) return;
  const errors: unknown[] = [];
  endSlot(row.slot, errors);
  throwAll(errors);
}

function endSlot(slot: TextSlot, errors: unknown[]): void {
  slot.child?.view.finish(errors);
  if (slot.region !== null) endRegion(slot.region, errors);
  if (slot.rows === null) return;
  for (const row of slot.rows) {
    row.entry?.view.finish(errors);
    if (row.slot !== undefined) endSlot(row.slot, errors);
  }
}

/** Whether two captures hold the same values; a leaf component's props can be one object of them. */
function sameValues(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((value, index) => {
    return Object.is(value, right[index]) || (left.length === 1 && sameProps(value, right[index]));
  });
}

/** The items of `items.map(…)`, or of `Array.from(items, …)`, each read once. */
function listOf(items: unknown, from: boolean): readonly unknown[] {
  if (from) {
    return Array.isArray(items) && items[Symbol.iterator] === ARRAY_ITERATOR ? items
      : Array.from(items as Iterable<unknown> | ArrayLike<unknown>);
  }
  if (Array.isArray(items)) return items;
  const collected: unknown[] = [];
  (items as { map(callback: (item: unknown) => void): unknown }).map((item) => { collected.push(item); });
  return collected;
}
const ARRAY_ITERATOR = Array.prototype[Symbol.iterator];

// ---------------------------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------------------------

/** Whether a region holds what changes without this view being evaluated: an ordinary component. */
function changesByItself(region: ViewRegion): boolean {
  if (region.nodes !== null) for (const node of region.nodes) if (!((node as unknown) instanceof TextView)) return true;
  if (region.rows !== null) for (const row of region.rows) if (changesByItself(row)) return true;
  return false;
}

function endRegion(region: ViewRegion, errors: unknown[]): void {
  try {
    region.dispose();
  } catch (error) {
    errors.push(error);
  }
}
