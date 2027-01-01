/**
 * Text views: a server program that writes its HTML as it evaluates (`wiki/compiler/server-html.md`).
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
 * What a site can do besides giving a value is not repeated: a site that calls something is guarded
 * by its own inputs, as in a browser (`TextView.same`).
 *
 * It shows what the view does, with the same creation numbers written shorter (`text-numbers.ts`), so a
 * browser adopts it the same way. `compiler/tests/delivery/views.test.ts` compares the two for every compiler case.
 */
import { captureBuildScope, createBuildScope, type BuildFrame, type BuildScope } from './build-scope';
import { cleanupOwners } from './cleanup';
import type { Computation } from './computation';
import { beginTextRead, endTextRead, followReads, pauseReads, resumeReads, textReads, type TextReads } from './text-reads';
import { bindEventPipes, createPropsCell, disposeEventPipes, sameProps, type EventPipeHandle, type PropsCell } from './components';
import { NEXT_ROW, TextRunScope, TextScope, WHOLE_NUMBER, type Position, type TextNumbers } from './text-numbers';
import { pageStyles } from './content-region';
import { patchDomProps } from './dom-props';
import {
  endUnregistered, getActiveApplicationRuntime, type ApplicationRuntime, type Entity, type PreparationDependency,
  type RenderPreparationOwner,
} from './kernel';
import { convertsItself, identityOf, type Identity } from './list-index';
import { readListLength } from './list-values';
import type { TemplateNode } from './markup';
import { mutatedSince, mutationTime, mutationTimeOf, noteReader } from './mutation-clock';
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
  /** Whether that is one element, whose number a row after it can continue (`NEXT_ROW`). */
  readonly oneNode: boolean;
  /** A fresh record of the element at hole `k`, which the browser's setters write. */
  element(k: number): TextElement;
  /** The start tag of an element whose only attribute is a class, with the HTML after it. */
  classTag(k: number, value: unknown, nextStatic: number, attrName?: string): string;
  /** The namespace content at hole `k` is created in (`ServerView.n`). */
  n(k: number, inherited: 'html' | 'svg' | undefined): 'html' | 'svg';
  /** Whether hole `k` is in one of the template's elements, and not at its top. */
  inside(k: number): boolean;
}

/** How the server's document prints what a text view shows (`server/src/text-plan.ts`). */
export interface TextPrinter {
  plan(template: TextTemplate, namespace: 'html' | 'svg'): TextPlan;
  text(value: unknown): string;
  /** What a region prints before its end text. */
  region(region: ViewRegion, markers: boolean): string;
  /** A printed row, its number opened by `first`; `id` is the whole number. */
  row(captured: CapturedRender, first: string | undefined, id: string | undefined, namespace: 'html' | 'svg', markers: boolean): string;
  flatRows(rows: FlatRenderList, first: string | undefined, namespace: 'html' | 'svg', markers: boolean): string;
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
  print(plan: TextPlan, view: TextNode, values: readonly unknown[], offset: number): string | null;
}

/**
 * The first print of a component whose setup only declares, with no instance
 * (`compiler/src/core/emit/flat-component.ts`, `UnmadeEntry`). The view keeps what its calls gave,
 * those of its setup first. It gives null when only an instance can show a value.
 */
export interface FlatComponent {
  /** Null when all it shows is another value, which `UnmadeEntry.child` writes. */
  readonly template: TextTemplate | null;
  readonly svg: boolean;
  /** How many of its calls are in its setup; -1 when nothing in it calls anything. */
  readonly calls: number;
  print(plan: TextPlan | null, view: UnmadeEntry, props: object): string | null;
}

/** The same for a row of a compiled row list, which reads its item where the list is written. */
interface FlatRow {
  readonly template: TextTemplate;
  readonly svg: boolean;
  print(plan: TextPlan, item: any, index: number): string | null;
}

// ---------------------------------------------------------------------------------------------
// A page
// ---------------------------------------------------------------------------------------------

/** A page being written as text, on its application runtime (`KernelState.text`). */
export interface TextPage {
  readonly printer: TextPrinter;
  readonly markers: boolean;
  readonly state: ApplicationRuntime['state'];
  /** What the site evaluated now has read. */
  readonly tracking: TextReads;
  /** What numbers the page's creations, when it is written with markers. */
  readonly numbers: TextNumbers | undefined;
  /** Counts the times data settled: an open view is evaluated again once per round. */
  round: number;
  /** Counts the open views printed so far, so an enclosing view hears of one inside it. */
  opened: number;
  /** Of `opened`, what instances under a guarded site added: they are asked again themselves. */
  nested: number;
  /** Counts the page's writes: what was written before one may be out of date. */
  clock: number;
  /** The component written last, to name when writing never ends (`server/src/session.ts`). */
  writer: string | null;
  /** Collects what suspended content reads, while it is evaluated (`SuspendEntry`). */
  reads: ContentReads | null;
  /** Every view printed now is evaluated again, so `reads` hears of all it shows. */
  again: boolean;
  /** The components made for suspended content that is not shown yet, to end when it crashes. */
  made: ComponentView[] | null;
  /** Active component setup/derivation wait receiver (`ComponentView.build`). */
  waitReceiver: { addWait(check: () => boolean): void } | null;
}

/** Writes the page of `runtime` as text from here on. */
export function openTextPage(
  runtime: ApplicationRuntime, printer: TextPrinter, markers: boolean, numbers: TextNumbers | undefined,
): TextPage {
  const { state } = runtime;
  return state.text = { printer, markers, state, tracking: textReads(), numbers, round: 0, opened: 0, nested: 0, clock: 0, writer: null, reads: null, again: false, made: null, waitReceiver: null };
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

/** Ends components in the order an owner ends what it holds: children first, siblings as they were made. */
function endMade(made: readonly ComponentView[], errors: unknown[]): void {
  const under = new Map<string | null, ComponentView[]>();
  for (const view of made) {
    const siblings = under.get(view.parent);
    if (siblings === undefined) under.set(view.parent, [view]);
    else siblings.push(view);
  }
  const end = (view: ComponentView): void => {
    const children = under.get(view.id);
    under.delete(view.id);
    children?.forEach(end);
    view.finish(errors);
  };
  // A component is made before those it shows, so one ended with its owner has already ended here.
  for (const view of made) end(view);
}

function throwAll(errors: readonly unknown[]): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `auwla: ${errors.length} cleanups failed`);
}

// ---------------------------------------------------------------------------------------------
// What a page is made of
// ---------------------------------------------------------------------------------------------

/** What the calls of a flat program gave, for the instance made in its place (`TextView.take`). */
class Left {
  readonly sites: TextSite[] = [];
  branches: (TextSite[] | undefined)[] | null = null;

  /** Whether a call read what can change. */
  get follows(): boolean {
    const read = (site: TextSite) => site.frame !== null;
    return this.sites.some(read) || (this.branches?.some((sites) => sites?.some(read)) ?? false);
  }
}

/** What a site or a row shows. It answers what a region and the session ask of a server's node. */
abstract class TextNode {
  /** What it wrote last. */
  html = '';

  constructor(protected readonly page: TextPage) {}

  /** Its HTML, evaluated again when it could be out of date. */
  abstract toString(): string;
  /** Advances open descendants during settlement without reassembling settled ancestors. Returns true if HTML may have changed. */
  advance(): boolean {
    const before = this.html;
    this.toString();
    return this.html !== before;
  }
  /** Whether it shows one node of its own, whose number a row after it can continue (`NEXT_ROW`). */
  abstract readonly oneNode: boolean;
  /** Whether the row it is now comes straight after one that is one node. */
  abstract after(follows: boolean): void;
  /** Whether it, or a view in it, waits for data: it is asked again each round. */
  abstract readonly waits: boolean;
  /**
   * Takes the number `to` where it has `from`: a row whose place in its list changed, which the
   * browser numbers by its place. Without `to`, only says whether it can. All in its element is
   * numbered from that element, so its own number is the only one to change.
   */
  abstract renumber(from: string, to?: string): boolean;
  /** Ends what it shows, children before their owner. Each runs even when an earlier one throws. */
  abstract finish(errors: unknown[]): void;

  get markers(): boolean {
    return this.page.markers;
  }

  // What a flat program calls and writes (`FlatProgram`, `FlatComponent`)

  /** What its calls gave, in order, and those in the branch of each conditional: an instance made instead takes them. */
  protected left: Left | null = null;
  /** The number of the element it writes: a leaf component's sites take their numbers after its own. */
  protected from = 0;

  /** Before a call, whose value `gave` then keeps. */
  abstract calls(): TextSite;

  gave<T>(site: TextSite, value: T): T {
    site.end(this.page, value);
    (this.left ??= new Left()).sites.push(site);
    return value;
  }

  gaveIn<T>(k: number, site: TextSite, value: T): T {
    site.end(this.page, value);
    const branches = (this.left ??= new Left()).branches ??= [];
    (branches[k] ??= []).push(site);
    return value;
  }

  /** The namespace of what is at hole `k` of `plan`. */
  protected abstract namespaceAt(plan: TextPlan, k: number): 'html' | 'svg';

  /** The plan of a branch, or of a leaf component, at hole `k` of `plan`. */
  planOf(plan: TextPlan, k: number, template: TextTemplate, svg: boolean): TextPlan {
    return this.page.printer.plan(template, svg ? 'svg' : this.namespaceAt(plan, k));
  }

  /** The number of the element at the top of `plan`: part `key` of the region `at`, counted from its own element. */
  part(at: number, key: string, plan: TextPlan): string {
    return this.innerPart(this.from + at, key, plan);
  }

  /** The same in a branch, whose element starts the numbers again. */
  innerPart(at: number, key: string, plan: TextPlan): string {
    return this.page.numbers === undefined ? '' : `<!--.${at}${key}${plan.roots[0]!}-->`;
  }

  /** A leaf component at hole `k` of `plan` (`TextView.leaf`), or null when it needs a view. */
  leafIn(plan: TextPlan, k: number, at: number, flat: FlatProgram, values: readonly unknown[]): string | null {
    return this.innerLeaf(plan, k, this.from + at, flat, values);
  }

  innerLeaf(plan: TextPlan, k: number, at: number, flat: FlatProgram, values: readonly unknown[]): string | null {
    const own = this.planOf(plan, k, flat.template, flat.svg);
    const { from } = this;
    this.from = at;
    const html = flat.print(own, this, values, 0);
    this.from = from;
    return html === null ? null : this.innerPart(at, '', own) + html;
  }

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

  // What a server's node answers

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

// ---------------------------------------------------------------------------------------------
// What a value mounts
// ---------------------------------------------------------------------------------------------

/** A compiled component given a view in place of its id runs its text program into it. */
type TextComponent = (view: ComponentView, parent: null, cell: PropsCell) => void;

const textComponents = new WeakSet<Function>();
const flatComponents = new WeakMap<Function, FlatComponent>();

/** Marks a compiled component that has a text program (`compiler/src/core/emit/dom.ts`). */
export function defineText<T extends Function>(component: T): T {
  textComponents.add(component);
  return component;
}

/** Where a component compiled only for whole pages (`compiler/src/core/emit/whole-pages.ts`) is asked for a view. */
export function needsView(): never {
  throw new Error(
    '[auwla] this server was built to send whole pages only, and something asked for a page that streams or for renderToString(). '
      + 'A build keeps both when the server code it reads can stream: `app.ssr(App, { mode: \'stream\' })`.',
  );
}

/** Gives a component the program that prints it without an instance (`UnmadeEntry`). */
export function defineFlat<T extends Function>(component: T, flat: FlatComponent): T {
  flatComponents.set(component, flat);
  return component;
}

/** What a region or another view shows as a text view. */
export interface TextEntry extends RenderEntry {
  readonly view: TextNode;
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

/** `left`: what its flat program evaluated before it gave up. */
function mountIn(
  page: TextPage, program: RenderProgram, values: readonly unknown[], owner: RenderOwner, left: Left | null = null,
): TextEntry | null {
  // Content an ordinary mount prepares off the page (`prepared-region.ts`) follows what it reads.
  if (page.state.preparation !== undefined && page.state.preparation !== page.reads) return null;
  if (program.text !== undefined) return new ProgramEntry(program.text, values, owner, page, left);
  if (program.component !== undefined) {
    const component = program.component as unknown as TextComponent;
    const flat = flatComponents.get(program.component);
    if (flat !== undefined && values[1] === undefined) return new UnmadeEntry(flat, component, values, owner, page);
    return textComponents.has(program.component) ? new ComponentEntry(component, values, owner, page) : null;
  }
  if (program.host !== undefined) return new HostEntry(program.host, program.attributes ?? propsObject, values, owner, page);
  if (program.native !== undefined) return new NativeEntry(program.native, values, owner, page);
  if (program.suspends !== undefined) return new SuspendEntry(program.suspends, values, owner, page);
  return program.head === undefined ? null : new HeadEntry(program.head, values, owner, page);
}

/** A stored JSX value's, a row's or a leaf component's: its program prints the values it was given last. */
class ProgramEntry implements TextEntry {
  readonly view: TextView;
  private print!: (values: readonly unknown[]) => string;

  /** `left`: what its flat program evaluated before it gave up. */
  constructor(program: TextProgram, private values: readonly unknown[], owner: RenderOwner, page: TextPage, left: Left | null = null) {
    const view = this.view = new TextView(owner, page);
    if (left !== null) view.take(left);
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
    if (!sameValues(values, this.values)) this.give(values);
  }

  /** Evaluates every site for `values`, as an ordinary row does each time its list runs. */
  give(values: readonly unknown[]): void {
    const { view } = this;
    this.values = values;
    view.fresh = true;
    view.refresh();
    view.fresh = false;
  }

  dispose(): void {
    this.view.dispose();
  }
}

/** A component call's: its props go through a cell, as an ordinary component's do. */
class ComponentEntry implements TextEntry {
  readonly view: ComponentView;
  private readonly cell: PropsCell;

  /** `from`: what an entry that had no instance knows of it (`UnmadeEntry.make`). */
  constructor(component: TextComponent, values: readonly unknown[], owner: RenderOwner, page: TextPage, from?: UnmadeEntry) {
    const cell = this.cell = createPropsCell(propsOf(values), values[1] as readonly unknown[] | undefined, values[2]);
    const view = this.view = new ComponentView(from === undefined ? childId(owner) : `${owner.id}/c${from.index}`,
      owner.entity?.id ?? null, page, owner.namespace);
    from?.hand(view);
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

/**
 * A component call's that has no instance: a component is made to be changed, and most of a page's
 * never are. It is printed from its props by its flat program. When it has to show anything else,
 * the instance is made then, and given what the program's calls gave, so that each call is run as
 * often as the instance alone would have run it.
 */
class UnmadeEntry extends TextNode implements TextEntry, Entity, RenderOwner {
  /** Its number among its owner's components. */
  readonly index: number;
  private readonly plan: TextPlan | null;
  private at: Position | undefined;
  private number: string | undefined;
  private follows = false;
  private body = '';
  private props: object;
  private clock = 0;
  private looked = 0;
  private made: ComponentEntry | null = null;
  /** The components it shows, by their hole: its instance shows the same ones. */
  kids: (Kid | undefined)[] | null = null;
  childCount = 0;
  /** A component it shows waits for data (`TextView.open`), in this round. */
  private open = false;
  private round = 0;
  /** What its components added to the page's counts, which its own calls did not. */
  private opened = 0;
  private heard = 0;

  constructor(
    private readonly flat: FlatComponent, private readonly component: TextComponent,
    private values: readonly unknown[], private readonly owner: RenderOwner, page: TextPage,
  ) {
    super(page);
    const { numbers } = page;
    this.props = (propsOf(values) ?? NO_PROPS) as object;
    this.index = nextChild(owner);
    this.plan = flat.template === null ? null : page.printer.plan(flat.template, flat.svg ? 'svg' : owner.namespace ?? 'html');
    if (numbers !== undefined) {
      this.at = numbers.here;
      this.follows = numbers.follows;
      numbers.follows = false;
      numbers.cloned = true;
      this.number = numbers.claim();
    }
    if (!this.print()) this.make();
  }

  get view(): this {
    return this;
  }

  get nodes(): Node[] {
    return [this as unknown as Node];
  }

  // What its components are mounted with

  get id(): string {
    return `${this.owner.id}/c${this.index}`;
  }

  get parent(): string | null {
    return this.owner.entity?.id ?? null;
  }

  get entity(): Entity {
    return this;
  }

  get batch(): null {
    return null;
  }

  get namespace(): 'html' | 'svg' | undefined {
    return this.owner.namespace;
  }

  /** The kernel's `Entity`: nothing schedules it. */
  render(): void {}

  // What its program evaluates and shows

  /** What a call reads is kept with it: an instance follows that. */
  calls(): TextSite {
    const site = new TextSite();
    site.begin(this.page);
    return site;
  }

  protected namespaceAt(plan: TextPlan | null, k: number): 'html' | 'svg' {
    return plan === null ? this.owner.namespace ?? 'html' : plan.n(k, this.owner.namespace);
  }

  /** What its caller shows while data it reads has not come. */
  get policy(): unknown {
    return this.values[2];
  }

  /** The component `value` calls, at hole `k`: its instance's region is `at`. Null when no text view can show it. */
  child(k: number, at: number, value: unknown): string | null {
    const captured = value === null || typeof value !== 'object' ? undefined : capturedRender(value);
    if (captured === undefined) return null;
    const { program, key, values } = captured;
    const { page } = this;
    const { numbers, opened } = page;
    const heard = page.reads === null ? 0 : page.reads.heard.length;
    const kids = this.kids ??= [];
    let kid = kids[k];
    if (kid !== undefined && (kid.program !== program || !Object.is(kid.key, key))) {
      kids[k] = undefined;
      kid.entry.dispose();
      kid = undefined;
    }
    // What it reads is its own to follow.
    const reads = pauseReads(page.tracking);
    let html: string;
    if (kid === undefined) {
      const owner = ownerIn(this, this.namespaceAt(this.plan, k));
      const { at: start } = this;
      const entry = numbers === undefined || start === undefined ? mountIn(page, program, values, owner)
        : (this.plan === null ? new TextScope(numbers, start.lead, start.base, `${start.prefix}${at}`)
          : new TextScope(numbers, '.', start.base + start.prefix, `${at}`)).build('v', () => mountIn(page, program, values, owner));
      if (entry === null) {
        resumeReads(page.tracking, reads);
        return null;
      }
      kids[k] = { entry, program, key };
      html = entry.view.html;
    } else {
      kid.entry.update(values);
      html = kid.entry.view.toString();
    }
    resumeReads(page.tracking, reads);
    this.opened += page.opened - opened;
    if (page.reads !== null) this.heard += page.reads.heard.length - heard;
    return html;
  }

  get oneNode(): boolean {
    return this.made === null ? this.plan !== null && this.plan.oneNode : this.made.view.oneNode;
  }

  get waits(): boolean {
    return this.made === null ? this.open : this.made.view.waits;
  }

  after(follows: boolean): void {
    if (this.made !== null) this.made.view.after(follows);
    if (this.follows === follows) return;
    this.follows = follows;
    this.join();
  }

  renumber(from: string, to?: string): boolean {
    const { at } = this;
    if (this.number !== from || at === undefined || at.prefix !== `${from.slice(1)}:` || !this.oneNode) return false;
    if (this.made !== null && !this.made.view.renumber(from, to)) return false;
    if (this.html.includes(WHOLE_NUMBER)) return false;
    if (to === undefined) return true;
    this.number = to;
    this.at = { ...at, prefix: `${to.slice(1)}:` };
    this.join();
    return true;
  }

  private join(): void {
    const { plan, number } = this;
    this.html = this.made !== null ? this.made.view.html
      : plan === null || number === undefined ? this.body
      : (this.follows && plan.oneNode ? NEXT_ROW : `<!--${number}${plan.roots[0]!}-->`) + this.body;
  }

  /** Prints it, or says that only an instance can show it. */
  private print(): boolean {
    const { page, flat } = this;
    this.clock = page.clock;
    this.round = page.round;
    noteReader?.(this.props);
    this.looked = mutationTime();
    this.opened = 0;
    this.heard = 0;
    const { opened, reads } = page;
    const heard = reads === null ? 0 : reads.heard.length;
    const html = flat.print(this.plan, this, this.props);
    if (html === null) return false;
    // It read data itself, which only an instance follows.
    if (page.opened - opened !== this.opened || (reads !== null && reads.heard.length - heard !== this.heard)) return false;
    this.open = this.opened > 0;
    this.body = html;
    this.join();
    return true;
  }

  /**
   * Makes the instance, where its numbers began, and as of when this was printed: it takes what every
   * call gave then, and an update finds what an edit since made out of date. Before
   * 2026-12-27 an edited prop dropped them all, so `const id = nextId()` ran twice.
   */
  private make(): void {
    const { page: { numbers }, at } = this;
    const mount = () => {
      mutationTimeOf(this.looked);
      try {
        this.made = new ComponentEntry(this.component, this.values, this.owner, this.page, this);
      } finally {
        mutationTimeOf(null);
      }
    };
    if (numbers === undefined || at === undefined) {
      mount();
    } else {
      numbers.at(at, () => {
        numbers.follows = this.follows;
        mount();
      });
    }
    this.body = '';
    this.join();
  }

  /** Gives `view`, its instance, its components and what its calls gave. */
  hand(view: ComponentView): void {
    const { left, flat: { calls } } = this;
    this.left = null;
    view.childCount = this.childCount;
    view.kids = this.kids;
    this.kids = null;
    if (left !== null) view.take(left, calls);
  }

  /** Whether something it was given was edited since it was printed. */
  private get edited(): boolean {
    const { props, looked } = this;
    if (mutationTime() === looked) return false;
    for (const name in props) if (mutatedSince((props as Record<string, unknown>)[name], looked)) return true;
    return false;
  }

  override advance(): boolean {
    if (this.made !== null) return this.made.view.advance();
    const before = this.html;
    this.toString();
    return this.html !== before;
  }

  override toString(): string {
    if (this.made !== null) return this.html = this.made.view.toString();
    const { page, open, kids } = this;
    if (this.clock !== page.clock || (open && this.round !== page.round) || (kids !== null && page.again)) {
      if (this.look()) return this.html = this.made!.view.toString();
    } else if (open) {
      page.opened++;
    }
    return this.html;
  }

  /** Something was written since it was printed. Whether its instance, made now, has yet to show an edit. */
  private look(): boolean {
    if (this.flat.calls < 0) {
      if (!this.print()) this.make();
    } else if (this.edited) {
      this.make();
      this.made!.update(this.values);
      return true;
    } else if (this.left?.follows || mutationTime() !== this.looked || this.kids !== null) {
      // Its components show more than it knows of: an instance asks them without its calls.
      this.make();
    } else {
      this.clock = this.page.clock;
    }
    return false;
  }

  update(values: readonly unknown[]): void {
    if (this.made !== null) {
      this.made.update(values);
      return;
    }
    const props = (propsOf(values) ?? NO_PROPS) as object;
    if (values[1] === undefined && sameProps(this.props, props)) {
      if (this.edited) this.look();
      return;
    }
    if (values[1] === undefined && this.flat.calls < 0) {
      this.values = values;
      this.props = props;
      if (!this.print()) this.make();
      return;
    }
    this.make();
    this.made!.update(values);
  }

  dispose(): void {
    const errors: unknown[] = [];
    this.finish(errors);
    throwAll(errors);
  }

  finish(errors: unknown[]): void {
    this.made?.view.finish(errors);
    endKids(this.kids, errors);
  }
}

/** A component shown without the instance around it (`UnmadeEntry.child`), as a child site would keep it. */
interface Kid {
  readonly entry: TextEntry;
  readonly program: RenderProgram;
  readonly key: unknown;
}

function endKids(kids: readonly (Kid | undefined)[] | null, errors: unknown[]): void {
  if (kids !== null) for (const kid of kids) kid?.entry.view.finish(errors);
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

  constructor(private readonly component: Function, private values: readonly unknown[], owner: RenderOwner, page: TextPage) {
    const view = this.view = new ComponentView(childId(owner), owner.entity?.id ?? null, page, owner.namespace);
    // Called for other props, or when something it read changed.
    view.mountValue(() => view.same(0, view.fresh) ? view.was : view.keep(0, this.called()));
  }

  private called(): unknown {
    const args = this.values[1] as readonly unknown[] | undefined;
    const bound = bindEventPipes(this.pipes, this.values[0], args !== undefined);
    this.pipes = bound.pipes;
    return Reflect.apply(this.component, undefined, args ?? [bound.props]);
  }

  get nodes(): Node[] {
    return [this.view as unknown as Node];
  }

  update(values: readonly unknown[]): void {
    const { view } = this;
    const same = sameProps(values[0], this.values[0]) && values[1] === this.values[1];
    this.values = values;
    if (same) return;
    view.fresh = true;
    view.refresh();
    view.fresh = false;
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
  /** Every read in order, of which a guarded site keeps its own (`TextView.same`). */
  readonly heard: PreparationDependency[] = [];

  consume(read: PreparationDependency): void {
    this.found.set(read.key, read);
    this.heard.push(read);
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
  /** Inside content still being prepared, which waits for this content's requests itself. */
  private readonly nested: boolean;
  private state: 'waiting' | 'shown' | 'crashed' = 'waiting';
  private content: ComponentView | null = null;
  /** What the content crashed with. */
  private failure: unknown = NOT_FAILED;
  /** The pending or error UI, and the failure an error UI shows. */
  private fallback: ComponentView | null = null;
  private shownFailure: unknown = NOT_FAILED;
  private inputs: readonly unknown[] = NO_VALUES;
  private looked = 0;
  /** Whether an input of the content or of its policy changed since it was written last. */
  private changed = false;

  constructor(
    private readonly suspends: SuspendedContent, private values: readonly unknown[],
    private readonly owner: RenderOwner, private readonly page: TextPage,
  ) {
    this.id = `${owner.id}/suspend${suspends.next()}`;
    this.nested = page.reads !== null;
    // The browser's holder, then its two comments.
    page.numbers?.skip(3);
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
    const { view } = this;
    this.changed = this.inputsChanged();
    view.html = this.nested || this.state === 'shown' ? this.shown() : this.prepared();
  }

  /** The content where it is, evaluated with what it reads now. */
  private shown(): string {
    if (this.nested) return this.evaluated().html;
    return this.attempt() ?? this.instead(this.failure);
  }

  /**
   * Evaluates the content, or gives null when it crashes. What it had set up is then undone, before
   * the error policy looks at anything it changed.
   */
  private attempt(): string | null {
    const { page } = this;
    const around = page.made;
    const prevWaitReceiver = page.waitReceiver;
    const made: ComponentView[] = page.made = [];
    // No frame of the content's is used again.
    const restore = captureBuildScope(false);
    try {
      const { html } = this.evaluated();
      if (around !== null) around.push(...made);
      return html;
    } catch (cause) {
      restore();
      this.failure = this.crash(cause, made);
      return null;
    } finally {
      page.made = around;
      page.waitReceiver = prevWaitReceiver;
    }
  }

  private evaluated(): ComponentView {
    if (this.content === null) {
      this.content = this.part('content', () => (this.values[0] as () => unknown)());
    } else {
      this.evaluateAgain(this.content);
    }
    return this.content;
  }

  /** The content once nothing it reads waits, or what its policy shows until then. */
  private prepared(): string {
    if (this.state === 'crashed') {
      // It is made again only for other inputs: the same ones would crash it again.
      if (!this.changed) return this.instead(this.failure);
      this.state = 'waiting';
    }
    const { page } = this;
    const { state } = page;
    const [around, again] = [state.preparation, page.again];
    const reads = page.reads = new ContentReads();
    state.preparation = reads;
    page.again = this.content !== null;
    // The browser makes the content in a fragment.
    if (this.content === null) page.numbers?.skip(1);
    let html: string | null;
    try {
      html = this.attempt();
    } finally {
      page.reads = null;
      state.preparation = around;
      page.again = again;
    }
    if (html === null) return this.instead(this.failure);

    let waits = false;
    for (const read of reads.found.values()) {
      const { status, error } = read.snapshot();
      if (status === 'error') return this.instead(error);
      if (status === 'pending') waits = true;
    }
    if (!waits) {
      this.dropFallback();
      this.state = 'shown';
      return html;
    }
    page.opened++;
    return this.instead(NOT_FAILED);
  }

  /** Ends the content, and what it had made of components it never showed. */
  private crash(cause: unknown, made: readonly ComponentView[]): unknown {
    const preparing = this.state !== 'shown';
    this.state = 'crashed';
    const errors: unknown[] = [];
    this.content?.finish(errors);
    this.content = null;
    endMade(made, errors);
    // The pending UI is there until its content is gone.
    this.dropFallback();
    this.inputsChanged();
    if (errors.length === 0) return cause;
    // As a region says it (`preparation.ts`, `prepared-region.ts`).
    return new AggregateError([cause, ...errors], `[auwla] ${preparing ? 'preparation' : 'atomic render'} and rollback failed`);
  }

  /** The pending UI, or the error UI for `failure`. Without an error policy the render fails. */
  private instead(failure: unknown): string {
    const { pending, error } = this.policy;
    if (failure !== NOT_FAILED && error === undefined) throw failure;
    if (this.fallback !== null && Object.is(this.shownFailure, failure)) {
      this.evaluateAgain(this.fallback);
      return this.fallback.html;
    }
    this.dropFallback();
    this.shownFailure = failure;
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
    fallback?.dispose();
  }

  private evaluateAgain(part: ComponentView): void {
    part.fresh = this.changed;
    part.refresh();
    part.fresh = false;
  }

  /**
   * One of the values it can show, in a view that owns what the value's own markup makes. It is read
   * again for other inputs, or when something it read changed.
   */
  private part(kind: string, read: () => unknown): ComponentView {
    const { owner, suspends } = this;
    const view = new ComponentView(`${this.id}/${kind}${suspends.next()}`, this.id, this.page, owner.namespace);
    view.mountValue(() => view.same(0, view.fresh) ? view.was : view.keep(0, read()), suspends.own);
    this.view.holds(view);
    return view;
  }

  private inputsChanged(): boolean {
    const next = (this.values[2] as () => readonly unknown[])();
    const { inputs, looked } = this;
    this.inputs = next;
    if (noteReader !== null) next.forEach(noteReader);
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
  return `${owner.id}/c${nextChild(owner)}`;
}

function nextChild(owner: RenderOwner): number {
  const entity = owner.entity!;
  const index = entity.childCount ?? 0;
  entity.childCount = index + 1;
  return index;
}

function ownerIn(owner: RenderOwner, namespace: 'html' | 'svg'): RenderOwner {
  return owner.namespace === namespace ? owner : { id: owner.id, batch: owner.batch, entity: owner.entity, namespace };
}

// ---------------------------------------------------------------------------------------------
// A view
// ---------------------------------------------------------------------------------------------

/** What a child site that only showed text keeps: its number, and the text. Most never show anything else. */
class PlainSlot {
  constructor(readonly scope: TextScope | undefined, public ready: unknown) {}
}

/** What one child site keeps between evaluations. */
class TextSlot {
  child: TextEntry | null = null;
  program: RenderProgram | null = null;
  key: unknown = undefined;
  /** A list's rows, once one of them holds an instance. */
  rows: TextRow[] | null = null;
  /** A server page's content (`page-content.ts`): the page shown, while a later one still streams. */
  page: PageContent | null = null;
  /** Content written through records, as a view's: what only an ordinary mount shows. */
  region: ViewRegion | null = null;
  /** The last value that did not wait, which a pending policy can ask to keep. */
  ready: unknown = undefined;
  /** Where a leaf component's numbers start (`leaf`). */
  taken: ReturnType<TextNumbers['place']> | null = null;
  /** What it showed last without an instance: a leaf component, or a list that nothing edited since (`time`). */
  html = '';
  /** A leaf component's number, in front of its HTML. */
  mark: string | null = null;
  /** The same of a list with rows that hold an instance. */
  written: WrittenRows | null = null;
  list: object | null = null;
  time = 0;
  hasReady = false;

  /** `scope`: the number this site took, in the order the sites were first written. */
  constructor(readonly scope: TextScope | undefined) {}
}

interface TextRow {
  readonly identity: Identity;
  /** Its place in the list, unless it is one that had to keep another (`RowNumbers`). */
  number: number;
  readonly program: RenderProgram | null;
  /** Null for a row that holds no instance. */
  readonly entry: TextEntry | null;
  /** What a row that is itself a list, a page or a value still waiting shows, as a child site does. */
  readonly slot?: TextSlot;
}

/** What a guarded site gave last, and what it read (`TextView.same`). */
class TextSite {
  value: unknown = undefined;
  /** Whether `value` is there to be shown again: its last evaluation ended. */
  known = false;
  /** Null when it read nothing that can change. */
  frame: Computation | null = null;
  private running: Computation | null = null;
  /** It read data that had not come, so the view around it is evaluated again. */
  waits = false;
  /** What it read for suspended content (`ContentReads`). */
  reads: readonly PreparationDependency[] | null = null;
  /** The page's counts when it was begun. */
  private opened = 0;
  private nested = 0;
  private heard = 0;

  /** Its value is evaluated next, and `end` takes it. */
  begin(page: TextPage): void {
    this.known = false;
    this.opened = page.opened;
    this.nested = page.nested;
    this.heard = page.reads === null ? 0 : page.reads.heard.length;
    this.running = beginTextRead(page.tracking, this.frame);
  }

  /** Its value, whose reads the site around it collects. */
  gave(value: unknown): void {
    this.value = value;
    this.known = true;
  }

  end(page: TextPage, value: unknown): void {
    this.frame = endTextRead(page.tracking, this.running!, this.frame !== null);
    this.running = null;
    this.value = value;
    this.waits = page.opened - this.opened !== page.nested - this.nested;
    this.reads = page.reads !== null && page.reads.heard.length > this.heard ? page.reads.heard.slice(this.heard) : null;
    this.known = true;
  }
}

/** A run of consecutive sibling route regions (`compiler/src/core/emit/text.ts`). */
class RouteRunSlot {
  active = -1;
  slot: TextSlot | null = null;
  guard: TextSite | null = null;
  multi: Map<number, { readonly slot: TextSlot; readonly guard: TextSite }> | null = null;

  constructor(readonly scope: TextRunScope | undefined) {}
}

/** A conditional: which branch it shows. */
class TextCond {
  readonly scope: TextScope | undefined;
  current = -1;
  branch: TextView | null = null;

  constructor(numbers: TextNumbers | undefined, inside: boolean) {
    // The browser makes its two comments itself.
    numbers?.skip(2);
    this.scope = numbers?.region(inside);
  }
}

/**
 * What a branch, a row, a stored JSX value or a component of a page written as text shows.
 */
export class TextView extends TextNode {
  /** Evaluates every site again and writes `html`. */
  again: () => void = nothing;

  /** Something in it waited for data, or can change by itself: evaluated again each round. */
  protected open = false;
  /** This view's own setup, derivations, or non-child sites waited for data. */
  protected ownOpen = false;
  /** Its own state or props changed since it was written. */
  protected stale = false;
  /** Whether a write came between this evaluation and the last, so what it holds may be edited. */
  protected edited = false;
  protected clock = 0;
  private round = 0;
  private childOpened = 0;
  private openKids: TextNode[] | null = null;
  private htmlDirty = false;
  private number: string | undefined = undefined;
  private owned: TextPlan | null = null;
  private slots: (TextSlot | PlainSlot | undefined)[] | null = null;
  private routeRuns: (RouteRunSlot | undefined)[] | null = null;
  private conds: (TextCond | undefined)[] | null = null;
  private fused: (ViewRegion[] | undefined)[] | null = null;
  /** Views its entry shows itself (`SuspendEntry`), to end with it. */
  private held: Set<TextView> | null = null;
  protected ended = false;
  /** Its guarded sites, by their number. */
  private sites: TextSite[] | null = null;
  /** The value `same` found. */
  was: any = undefined;
  /** It was given values to show, so every site of it is evaluated. */
  fresh = false;
  /** The end text of the site placed last, as written. */
  private tail = '';

  constructor(
    /** What its children mount with: the component around it. A component is its own. */
    protected owner: RenderOwner,
    page: TextPage,
  ) {
    super(page);
  }

  /** Runs `write` as one evaluation, noting what would make it out of date. */
  evaluate(write: () => void): void {
    const { page } = this;
    const { opened, clock } = page;
    this.edited = this.clock !== clock;
    this.stale = false;
    this.open = false;
    this.ownOpen = false;
    this.htmlDirty = false;
    this.childOpened = 0;
    this.openKids = null;
    this.round = page.round;
    this.clock = clock;
    write();
    if (page.opened - opened > this.childOpened) this.ownOpen = true;
    if (this.ownOpen || this.openKids !== null) this.open = true;
    if (this.open) page.opened++;
  }

  refresh(): void {
    this.evaluate(this.again);
  }

  override advance(): boolean {
    const { page } = this;
    if (this.stale || page.again || page.reads !== null || this.clock !== page.clock || (this.ownOpen && this.round !== page.round)) {
      this.refresh();
      return true;
    }
    if (this.open && this.round !== page.round) {
      const kids = this.openKids;
      if (kids === null) {
        this.refresh();
        return true;
      }
      this.round = page.round;
      let anyChanged = false;
      let stillOpen = false;
      for (let i = 0; i < kids.length; i++) {
        const kid = kids[i]!;
        if (kid.advance()) anyChanged = true;
        if (kid.waits) stillOpen = true;
        if (this.stale || this.clock !== page.clock) {
          this.refresh();
          return true;
        }
      }
      if (anyChanged) this.htmlDirty = true;
      this.open = stillOpen;
      if (!stillOpen) this.openKids = null;
      if (this.open) page.opened++;
      return anyChanged;
    }
    if (this.open) page.opened++;
    return false;
  }

  override toString(): string {
    const { page } = this;
    if (this.htmlDirty || this.stale || page.again || (this.open && this.round !== page.round) || this.clock !== page.clock) this.refresh();
    else if (this.open) page.opened++;
    return this.html;
  }

  get waits(): boolean {
    return this.open;
  }

  /** Whether nothing was written since it was: it waits for nothing but data. */
  get settled(): boolean {
    return !this.stale && this.clock === this.page.clock;
  }

  // Guarded sites ----------------------------------------------------------------------------

  /**
   * Whether guarded site `n` still gives what it gave, which `was` then holds: no input the program
   * can name changed (`changed`), and nothing it was found to read did. Otherwise its value is
   * evaluated next, and `keep` takes it. The condition is the ordinary program's, so a call in a
   * site runs as often as it does in a browser.
   */
  same(n: number, changed: unknown): boolean {
    const { page } = this;
    const sites = this.sites ??= [];
    const site = sites[n] ??= new TextSite();
    if (site.known && !changed && !(site.frame !== null && site.frame.changed())) {
      this.reuse(site);
      return true;
    }
    site.begin(page);
    return false;
  }

  /** Takes what guarded site `n` gave, and ends collecting what it read. */
  keep<T>(n: number, value: T): T {
    this.sites![n]!.end(this.page, value);
    return value;
  }

  /**
   * Takes what a program without this instance evaluated (`UnmadeEntry`): the first `setup` calls are
   * its setup's, which asks for them (`given`), and then what each guarded site gave.
   */
  take({ sites, branches }: Left, setup = 0): void {
    if (setup > 0) this.handed = sites;
    this.sites = setup > 0 ? sites.slice(setup) : sites;
    this.inBranches = branches;
  }

  private handed: readonly TextSite[] | null = null;
  /** What the branch each conditional shows first already evaluated, by its hole. */
  private inBranches: (TextSite[] | undefined)[] | null = null;
  /** Reusable scratch sites for flat rows/leaves: avoids allocating TextSite + Left when printing succeeds. */
  private scratchSites: TextSite[] | null = null;
  private scratchCount = 0;
  private flatActive = false;

  /**
   * A row and a leaf component are evaluated in the guard of the site that shows them, which collects
   * what their calls read.
   */
  calls(): TextSite {
    if (this.flatActive) {
      const pool = this.scratchSites!;
      const index = this.scratchCount++;
      return pool[index] ??= new TextSite();
    }
    return new TextSite();
  }

  override gave<T>(site: TextSite, value: T): T {
    site.value = value;
    site.known = true;
    if (!this.flatActive) {
      (this.left ??= new Left()).sites.push(site);
    }
    return value;
  }

  override gaveIn<T>(k: number, site: TextSite, value: T): T {
    site.gave(value);
    const branches = (this.left ??= new Left()).branches ??= [];
    (branches[k] ??= []).push(site);
    return value;
  }

  protected namespaceAt(plan: TextPlan, k: number): 'html' | 'svg' {
    return plan.n(k, this.owner.namespace);
  }

  /** Runs a flat program for the element numbered `from`. When it gives null, `left` holds what its calls gave. */
  private flatly(flat: FlatRow | FlatProgram, plan: TextPlan, captured: readonly unknown[] | null, item: unknown, index: number, from: number): string | null {
    this.left = null;
    this.from = from;
    this.scratchCount = 0;
    this.scratchSites ??= [];
    this.flatActive = true;
    let html: string | null;
    try {
      html = captured === null ? (flat as FlatRow).print(plan, item, index) : (flat as FlatProgram).print(plan, this, captured, 0);
    } finally {
      this.flatActive = false;
    }
    // Only materialize `Left` from scratch sites when the flat program bails out (`html === null`).
    if (html === null && this.scratchCount > 0) {
      const left = this.left ??= new Left();
      const pool = this.scratchSites!;
      for (let i = 0; i < this.scratchCount; i++) {
        left.sites.push(pool[i]!);
        // Detach handed-over site so a later row cannot overwrite its stored value.
        pool[i] = new TextSite();
      }
    }
    return html;
  }

  /** Whether call `n` of its setup was run before it was made, and gave `was`. */
  given(n: number): boolean {
    const site = this.handed?.[n];
    if (site === undefined) return false;
    if (site.frame !== null) followReads(this.page.tracking, site.frame);
    this.reuse(site);
    return true;
  }

  /** Takes what `site` gave again, with what it read. */
  private reuse(site: TextSite): void {
    const { page } = this;
    this.was = site.value;
    if (site.waits) page.opened++;
    if (page.reads !== null && site.reads !== null) for (const read of site.reads) page.reads.consume(read);
  }

  /** The components that were shown before it was made, until its sites take them. */
  kids: (Kid | undefined)[] | null = null;

  // Its own numbers --------------------------------------------------------------------------

  /** Clones `template`: takes its numbers, as `cloneView` does, and gives its constant HTML. */
  plan(template: TextTemplate, svg = false): TextPlan {
    const { numbers, printer } = this.page;
    if (numbers !== undefined) {
      numbers.cloned = true;
      this.number = numbers.claim();
      numbers.skip(template.fragments);
      this.follows = numbers.follows;
      numbers.follows = false;
    }
    return this.owned = printer.plan(template, svg ? 'svg' : this.owner.namespace ?? 'html');
  }

  /** A component that renders nothing: it takes the number of the browser's empty fragment (`emptyView`). */
  none(): void {
    this.page.numbers?.skip(1);
  }

  /** A text and nothing else. The browser's program makes it before its fragment, or after (`cloneTextView`). */
  textRoot(fragmentFirst: boolean): void {
    const { numbers } = this.page;
    if (numbers !== undefined) {
      if (fragmentFirst) numbers.skip(1);
      this.number = numbers.claim();
      if (!fragmentFirst) numbers.skip(1);
    }
    this.owned = TEXT_ROOT;
  }

  /** Whether its number is left to the row before it. */
  private follows = false;

  /** The number in front of root `index`. */
  mark(index: number): string {
    if (this.number === undefined) return '';
    return this.follows && this.oneNode ? NEXT_ROW : `<!--${this.number}${this.owned!.roots[index]!}-->`;
  }

  /** Whether it shows one node of its own, whose number a row after it can continue (`NEXT_ROW`). */
  get oneNode(): boolean {
    const { owned } = this;
    return owned !== null && owned.oneNode;
  }

  /** Whether the row it is now comes straight after one that is one node. */
  after(follows: boolean): void {
    if (this.follows === follows) return;
    this.follows = follows;
    if (this.oneNode) this.refresh();
  }

  renumber(from: string, to?: string): boolean {
    if (this.number !== from || !this.oneNode || this.html.includes(WHOLE_NUMBER)) return false;
    if (to === undefined) return true;
    this.number = to;
    this.stale = true;
    return true;
  }

  /** The end text of root `index`, which carries its number. HTML holds no empty text: the browser makes it. */
  end(written: string, index: number): string {
    return written === '' ? '' : this.mark(index) + written;
  }

  // Children ---------------------------------------------------------------------------------

  /** What the child site at hole `k` shows. */
  show(k: number, value: unknown, indexed: boolean): string {
    if (value === null || typeof value !== 'object') {
      const slots = this.slots ??= [];
      const slot = slots[k];
      if (slot === undefined && this.kids === null) {
        slots[k] = new PlainSlot(this.page.numbers?.region(this.inside(k)), value);
        return this.page.printer.text(value);
      }
      if (slot instanceof PlainSlot) {
        slot.ready = value;
        return this.page.printer.text(value);
      }
    }
    const content = this.place(k, value, indexed);
    return content === '' ? this.tail : content + this.tail;
  }

  /**
   * A run of `count` consecutive sibling route regions starting at hole `k`
   * (`compiler/src/core/emit/text.ts`). Only the matched index(es) allocate a slot and evaluate
   * their component, while reserving all `count` creation numbers so hydration matches the browser.
   */
  routeRun(
    k: number,
    count: number,
    matched: number | readonly number[],
    render: (index: number) => unknown,
    changed?: (index: number) => unknown,
  ): string {
    const runs = this.routeRuns ??= [];
    let run = runs[k];
    if (run === undefined) {
      run = runs[k] = new RouteRunSlot(this.page.numbers?.reserveRun(this.inside(k), count));
    }
    if (typeof matched === 'number') {
      if (run.multi !== null) {
        for (const entry of run.multi.values()) {
          this.dropChild(entry.slot);
          this.dropRows(entry.slot);
        }
        run.multi = null;
      }
      if (matched < 0) {
        if (run.slot !== null) {
          this.dropChild(run.slot);
          this.dropRows(run.slot);
          run.slot = null;
          run.guard = null;
          run.active = -1;
        }
        return '';
      }
      if (run.active !== matched) {
        if (run.slot !== null) {
          this.dropChild(run.slot);
          this.dropRows(run.slot);
        }
        run.active = matched;
        run.slot = new TextSlot(run.scope?.at(matched));
        run.guard = new TextSite();
      }
      const value = this.evalGuarded(run.guard!, changed === undefined ? false : changed(matched), () => render(matched));
      const content = this.placeIn(k, run.slot!, value, false);
      return content === '' ? this.tail : content + this.tail;
    }
    // Multiple sibling routes matched simultaneously (e.g. custom resolver).
    if (run.slot !== null) {
      this.dropChild(run.slot);
      this.dropRows(run.slot);
      run.slot = null;
      run.guard = null;
      run.active = -1;
    }
    const activeSet = new Set(matched);
    const multi = run.multi ??= new Map();
    for (const [index, entry] of multi) {
      if (!activeSet.has(index)) {
        this.dropChild(entry.slot);
        this.dropRows(entry.slot);
        multi.delete(index);
      }
    }
    let html = '';
    for (let i = 0; i < matched.length; i++) {
      const index = matched[i]!;
      let entry = multi.get(index);
      if (entry === undefined) {
        entry = { slot: new TextSlot(run.scope?.at(index)), guard: new TextSite() };
        multi.set(index, entry);
      }
      const value = this.evalGuarded(entry.guard, changed === undefined ? false : changed(index), () => render(index));
      const content = this.placeIn(k, entry.slot, value, false);
      html += content === '' ? this.tail : content + this.tail;
    }
    return html;
  }

  private evalGuarded(site: TextSite, changed: unknown, compute: () => unknown): unknown {
    const { page } = this;
    if (site.known && !changed && !(site.frame !== null && site.frame.changed())) {
      this.reuse(site);
      return site.value;
    }
    site.begin(page);
    const value = compute();
    site.end(page, value);
    return value;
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
    if (known instanceof TextSlot) return known;
    if (known !== undefined) {
      const slot = slots[k] = new TextSlot(known.scope);
      slot.ready = known.ready;
      slot.hasReady = true;
      return slot;
    }
    const slot = slots[k] = new TextSlot(this.page.numbers?.region(this.inside(k)));
    const kid = this.kids?.[k];
    if (kid !== undefined) {
      this.kids![k] = undefined;
      slot.child = kid.entry;
      slot.program = kid.program;
      slot.key = kid.key;
    }
    return slot;
  }

  private inside(k: number): boolean {
    return this.owned !== null && this.owned.inside(k);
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
        this.ownOpen = true;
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
    if (captured === undefined && isPageContent(value)) {
      const { page } = slot;
      this.dropChild(slot);
      this.dropRows(slot);
      slot.page = page;
      html = (this.page.markers ? PAGE : '') + this.placePage(slot, value);
    } else if (captured !== undefined) {
      slot.page = null;
      this.dropRows(slot);
      html = this.placeValue(k, slot, captured);
    } else {
      this.dropChild(slot);
      html = this.placeList(k, slot, value, indexed);
    }
    if (html === null) return this.inRegion(k, slot, value, indexed);
    this.tail = '';
    return html;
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
    slot.list = null;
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
    const mark = scope === undefined || page.html === '' ? '' : `${scope.first('v')}-->`;
    return mark + page.html + pageStyles(page, this.page.state.environment.nonce);
  }

  private within(k: number): 'html' | 'svg' {
    return this.owned === null ? this.owner.namespace ?? 'html' : this.owned.n(k, this.owner.namespace);
  }

  /** A stored JSX value or a component call, or null when only an ordinary mount shows it. */
  private placeValue(k: number, slot: TextSlot, captured: CapturedRender): string | null {
    const { program, key, values } = captured;
    const { page } = this;
    if (slot.child !== null) {
      if (slot.program === program && Object.is(slot.key, key)) {
        const before = page.opened;
        slot.child.update(values);
        const html = slot.child.view.toString();
        const delta = page.opened - before;
        if (delta > 0) {
          this.childOpened += delta;
          (this.openKids ??= []).push(slot.child.view);
        }
        return html;
      }
      this.dropChild(slot);
    }
    const { scope } = slot;
    const namespace = this.within(k);
    const written = this.withoutInstance(captured, scope, 'v', namespace);
    if (written !== null) return written;
    const { left } = this;

    const owner = ownerIn(this.owner, namespace);
    const before = page.opened;
    const entry = scope === undefined ? mountIn(page, program, values, owner, left)
      : scope.build('v', () => mountIn(page, program, values, owner, left));
    if (entry === null) return null;
    const delta = page.opened - before;
    if (delta > 0) {
      this.childOpened += delta;
      (this.openKids ??= []).push(entry.view);
    }
    slot.child = entry;
    slot.program = program;
    slot.key = key;
    return entry.view.html;
  }

  /** A value's HTML when it needs no view of its own, numbered as part `key` of `scope`; null when it does. */
  private withoutInstance(captured: CapturedRender, scope: TextScope | undefined, key: string, namespace: 'html' | 'svg'): string | null {
    const { page } = this;
    this.left = null;
    const { flat } = captured.program;
    if (flat !== undefined) {
      const plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
      const html = this.flatly(flat, plan, captured.values, undefined, 0, 0);
      if (html === null || scope === undefined) return html;
      page.numbers!.cloned = true;
      return `${scope.first(key)}${plan.roots[0]!}-->${html}`;
    }
    if (!printsFromValues(captured)) return null;
    if (scope === undefined) return page.printer.row(captured, undefined, undefined, namespace, page.markers);
    page.numbers!.cloned = true;
    return page.printer.row(captured, scope.first(key), `${scope.whole.id}${key}:0`, namespace, page.markers);
  }

  /**
   * An array's rows, or null for what is no array. The same array gives the same rows while nothing
   * was edited in place, but for those holding an instance (`WrittenRows`).
   */
  private placeList(k: number, slot: TextSlot, list: object, indexed: boolean): string | null {
    const time = mutationTime();
    if (slot.list === list && (slot.time === time || FlatRenderList.of(list) !== undefined)) {
      const html = slot.written === null ? slot.html : slot.written.again();
      if (html !== null) return html;
    }
    slot.list = null;
    slot.html = '';
    slot.written = null;
    const { opened, clock } = this.page;
    const html = this.placeRows(k, slot, list, indexed, clock);
    if (html !== null && slot.rows === null && this.page.opened === opened) {
      slot.list = list;
      slot.time = time;
      slot.html = html;
    } else if (html !== null && slot.written !== null) {
      slot.list = list;
      slot.time = time;
    }
    return html;
  }

  /** An array's rows, or null for what is no array. Sets `slot.written` when rows hold instances. */
  private placeRows(k: number, slot: TextSlot, list: object, indexed: boolean, clock: number): string | null {
    const { page } = this;
    const { printer, markers } = page;
    const { scope } = slot;
    const namespace = this.within(k);

    const printed = FlatRenderList.of(list);
    if (printed !== undefined) {
      this.dropRows(slot);
      if (page.numbers !== undefined && printed.count > 0) page.numbers.cloned = true;
      return printer.flatRows(printed, scope?.first('r'), namespace, markers);
    }
    if (!Array.isArray(list)) return null;

    // Each item is read once, and all of them are known before the first is shown.
    const length = readListLength(list);
    if (length === 0) {
      this.dropRows(slot);
      return '';
    }

    // Fast path for a fresh homogeneous flat list (`slot.rows === null`, e.g. `Array.from(..., createKeyedRenderValue)`):
    // scans items once without allocating `items[]`/`parts[]`/`ensureRows`, and prints all rows inside one `try/finally`.
    let preRenderedHtml = '';
    let startAt = 0;
    let preLast = -1;
    let preFlat: FlatProgram | null = null;
    let prePlan: TextPlan | null = null;
    let preMark = '';
    let preBailMount = false;
    let items: unknown[] | null = null;
    let captures: (CapturedRender | null | undefined)[] | null = null;
    let places: number[] | null = null;

    if (slot.rows === null && (0 in list)) {
      const firstItem: unknown = list[0];
      if (firstItem !== null && typeof firstItem === 'object') {
        const firstCap = capturedRender(firstItem);
        const firstFlat = firstCap !== undefined && isTextProgram(firstCap.program) ? firstCap.program.flat : undefined;
        if (firstFlat !== undefined && !convertsItself(firstCap!.key)) {
          const firstProgram = firstCap!.program;
          const flatCaps = new Array<CapturedRender>(length);
          flatCaps[0] = firstCap!;
          let homogeneous = true;
          let scanBreak = 0;
          let breakIsHole = false;
          let breakItem: unknown = undefined;
          let breakCap: CapturedRender | null | undefined = null;

          for (let index = 1; index < length; index++) {
            if (!(index in list)) {
              homogeneous = false;
              scanBreak = index;
              breakIsHole = true;
              break;
            }
            const item: unknown = list[index];
            let cap: CapturedRender | null | undefined = null;
            if (item !== null && typeof item === 'object') {
              cap = capturedRender(item);
              if (cap !== undefined && !isTextProgram(cap.program)) cap = undefined;
            }
            if (cap !== null && cap !== undefined && cap.program === firstProgram && !convertsItself(cap.key)) {
              flatCaps[index] = cap;
              continue;
            }
            homogeneous = false;
            scanBreak = index;
            breakItem = item;
            breakCap = cap;
            break;
          }

          if (homogeneous) {
            const plan = printer.plan(firstFlat.template, firstFlat.svg ? 'svg' : namespace);
            const scopePrefix = scope === undefined ? '' : scope.first('r');
            const mark = scope === undefined ? '' : `v${plan.roots[0]!}-->`;
            const oneNode = plan.oneNode;
            this.left = null;
            this.from = 0;
            this.scratchSites ??= [];
            this.flatActive = true;
            let html = '';
            let bailAt = -1;
            try {
              for (let at = 0; at < length; at++) {
                this.scratchCount = 0;
                const written = firstFlat.print(plan, this, flatCaps[at]!.values, 0);
                if (written === null) {
                  bailAt = at;
                  break;
                }
                if (scope !== undefined) {
                  html += at === 0 || !oneNode ? `${scopePrefix}${at}${mark}${written}` : `${NEXT_ROW}${written}`;
                } else {
                  html += written;
                }
              }
            } finally {
              this.flatActive = false;
            }
            if (bailAt === -1) {
              if (scope !== undefined) page.numbers!.cloned = true;
              slot.rows = null;
              return html;
            }
            // Row `bailAt` bailed out of `flat.print`: preserve rows `0..bailAt-1` and materialize
            // `this.left` from `scratchSites` so row `bailAt` mounts without re-running its calls.
            if (scope !== undefined && bailAt > 0) page.numbers!.cloned = true;
            if (this.scratchCount > 0) {
              const left = this.left ??= new Left();
              const pool = this.scratchSites!;
              for (let i = 0; i < this.scratchCount; i++) {
                left.sites.push(pool[i]!);
                pool[i] = new TextSite();
              }
            }
            preRenderedHtml = html;
            startAt = bailAt;
            preLast = bailAt > 0 && oneNode ? bailAt - 1 : -1;
            preFlat = firstFlat;
            prePlan = plan;
            preMark = mark;
            preBailMount = true;
            items = flatCaps as unknown[];
            captures = flatCaps;
          } else {
            // Scan stopped at `scanBreak`; keep `0..scanBreak-1` and continue without re-reading `list[0..scanBreak]`.
            items = [];
            captures = [];
            for (let i = 0; i < scanBreak; i++) {
              items.push(flatCaps[i]);
              captures.push(flatCaps[i]);
            }
            if (breakIsHole) {
              places = items.map((_item, at) => at);
            } else {
              items.push(breakItem);
              captures.push(breakCap);
            }
            for (let index = scanBreak + 1; index < length; index++) {
              if (!(index in list)) {
                places ??= items.map((_item, at) => at);
                continue;
              }
              places?.push(index);
              const item: unknown = list[index];
              let captured: CapturedRender | null | undefined = null;
              if (item !== null && typeof item === 'object') {
                captured = capturedRender(item);
                if (captured !== undefined && !isTextProgram(captured.program)) captured = undefined;
              }
              items.push(item);
              captures.push(captured);
            }
          }
        } else {
          // Index 0 was read and did not qualify for the homogeneous flat path; keep it without re-reading `list[0]`.
          items = [firstItem];
          captures = [firstCap !== undefined && !isTextProgram(firstCap.program) ? undefined : firstCap];
          for (let index = 1; index < length; index++) {
            if (!(index in list)) {
              places ??= items.map((_item, at) => at);
              continue;
            }
            places?.push(index);
            const item: unknown = list[index];
            let captured: CapturedRender | null | undefined = null;
            if (item !== null && typeof item === 'object') {
              captured = capturedRender(item);
              if (captured !== undefined && !isTextProgram(captured.program)) captured = undefined;
            }
            items.push(item);
            captures.push(captured);
          }
        }
      } else {
        // Index 0 is a primitive/null; keep it without re-reading `list[0]`.
        items = [firstItem];
        captures = [null];
        for (let index = 1; index < length; index++) {
          if (!(index in list)) {
            places ??= items.map((_item, at) => at);
            continue;
          }
          places?.push(index);
          const item: unknown = list[index];
          let captured: CapturedRender | null | undefined = null;
          if (item !== null && typeof item === 'object') {
            captured = capturedRender(item);
            if (captured !== undefined && !isTextProgram(captured.program)) captured = undefined;
          }
          items.push(item);
          captures.push(captured);
        }
      }
    }

    if (items === null || captures === null) {
      items = [];
      // Null for a text; undefined for what only a site can show: another list, a page, a value still waiting.
      captures = [];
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
          if (captured !== undefined && !isTextProgram(captured.program)) captured = undefined;
        }
        items.push(item);
        captures.push(captured);
      }
    }

    const kept = slot.rows === null ? null : new KeptRows(slot.rows);
    const numbers = slot.rows === null || scope === undefined ? null : new RowNumbers(slot.rows, scope, 'v', items.length);
    const owner = ownerIn(this.owner, namespace);
    let rows: TextRow[] | null = null;
    let parts: (string | TextNode)[] | null = null;
    let instances = false;
    let html = preRenderedHtml;
    let flat: FlatProgram | null = preFlat;
    let plan: TextPlan | null = prePlan;
    let mark = preMark;
    // The number of the row just written, when it is one node of the same program (`NEXT_ROW`).
    let last = preLast;
    const ensureRows = (upTo: number): TextRow[] => {
      if (rows !== null) return rows;
      parts = [];
      const built: TextRow[] = [];
      for (let prev = 0; prev < upTo; prev++) {
        const prevCap = captures[prev];
        const prevIdx = places === null ? prev : places[prev]!;
        if (prevCap === null) {
          built.push({ identity: identityOf(undefined, prevIdx), number: prev, program: null, entry: null });
        } else {
          built.push({ identity: identityOf(prevCap!.key, prevIdx), number: numbers?.at(prev) ?? prev, program: prevCap!.program, entry: null });
        }
      }
      if (html !== '') parts.push(html);
      return built;
    };
    for (let at = startAt; at < items.length; at++) {
      const captured = captures[at];
      const index = places === null ? at : places[at]!;
      if (captured === undefined) {
        const identity = identityOf(capturedRender(items[at])?.key, index);
        const before = kept?.take(identity);
        if (before !== undefined && before.slot === undefined) dropRow(before);
        const number = before?.slot !== undefined ? before.number : numbers?.at(at) ?? at;
        const place = before?.slot
          ?? new TextSlot(scope?.row(number));
        last = -1;
        const content = this.placeIn(k, place, items[at], indexed);
        rows = ensureRows(at);
        html += content + this.tail;
        rows.push({ identity, number, program: null, entry: null, slot: place });
        instances = true;
        continue;
      }
      if (captured === null) {
        last = -1;
        const text = printer.text(items[at]);
        html += text;
        if (rows !== null) {
          parts!.push(text);
          rows.push({ identity: identityOf(undefined, index), number: at, program: null, entry: null });
        }
        continue;
      }
      const { program, values, key } = captured;
      const keyRuns = convertsItself(key);
      let identity: Identity | undefined;
      if (kept !== null || keyRuns) {
        identity = identityOf(key, index);
        // From here on each row is kept with its identity: none is made again for a later row that needs them.
        if (keyRuns) rows = ensureRows(at);
      }
      const before = kept === null ? undefined : kept.take(identity!);
      if (before !== undefined && before.entry !== null && before.program === program) {
        const { view } = before.entry;
        numbers?.move(before, at);
        view.after(last !== -1 && last === before.number - 1);
        last = view.oneNode ? before.number : -1;
        before.entry.update(values);
        rows = ensureRows(at);
        html += view.toString();
        parts!.push(view);
        rows.push(before);
        instances = true;
        continue;
      }
      if (before !== undefined) dropRow(before);
      const number = numbers?.at(at) ?? at;

      let written: string | null;
      if (preBailMount) {
        // Row `startAt` already tried `flat.print`, returned null, and stored any calls in `this.left`.
        preBailMount = false;
        written = null;
      } else if (program.flat !== undefined) {
        if (program.flat !== flat) {
          flat = program.flat;
          plan = printer.plan(flat.template, flat.svg ? 'svg' : namespace);
          mark = `v${plan.roots[0]!}-->`;
          last = -1;
        }
        written = this.flatly(flat, plan!, values, undefined, 0, 0);
        if (written !== null && scope !== undefined) {
          page.numbers!.cloned = true;
          written = (last === number - 1 && last !== -1 && plan!.oneNode ? NEXT_ROW : `${scope.first('r')}${number}${mark}`) + written;
          last = plan!.oneNode ? number : -1;
        }
      } else {
        written = this.withoutInstance(captured, scope, `r${number}v`, namespace);
        if (written !== null) last = -1;
      }
      let entry: TextEntry | null = null;
      if (written === null) {
        const follows = last !== -1 && last === number - 1;
        const { left } = this;
        entry = scope === undefined ? mountIn(page, program, values, owner, left)!
          : scope.build(`r${number}v`, () => mountIn(page, program, values, owner, left)!, follows);
        last = entry.view.oneNode ? number : -1;
        written = entry.view.html;
        rows = ensureRows(at);
        html += written;
        parts!.push(entry.view);
        rows.push({ identity: identity ?? identityOf(key, index), number, program, entry });
        instances = true;
        continue;
      }
      html += written;
      if (rows !== null) {
        parts!.push(written);
        rows.push({ identity: identity ?? identityOf(key, index), number, program, entry: null });
      }
    }
    slot.rows = instances ? rows : null;
    if (slot.rows !== null && parts !== null && slot.rows.every((row) => row.slot === undefined)) {
      slot.written = new WrittenRows(page, clock, parts, html);
    }
    kept?.drop();
    return html;
  }

  /** What only an ordinary mount shows: as a view shows it, then printed. */
  private inRegion(k: number, slot: TextSlot, value: unknown, indexed: boolean): string {
    this.dropChild(slot);
    this.dropRows(slot);
    const region = slot.region ??= new ViewRegion(ownerIn(this.owner, this.within(k)), indexed, slot.scope?.whole, '');
    region.write(value);
    return this.regionHtml(region);
  }

  private regionHtml(region: ViewRegion): string {
    if (changesByItself(region)) {
      this.open = true;
      this.ownOpen = true;
    }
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
      const { numbers } = this.page;
      regions = parts.map(() => new ViewRegion(owner, true, numbers?.reserve(), ''));
      (this.fused ??= [])[k] = regions;
    }
    for (let at = 0; at < regions.length; at++) {
      if (presentationOf(parts[at]) !== undefined) {
        this.open = true;
        this.ownOpen = true;
      }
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
  cond(k: number, index: number, branches: readonly (TextProgram | null)[]): string {
    const cond = (this.conds ??= [])[k] ??= new TextCond(this.page.numbers, this.inside(k));
    const before = this.page.opened;
    if (index === cond.current) {
      cond.branch?.refresh();
    } else {
      cond.branch?.dispose();
      cond.branch = null;
      cond.current = index;
      const program = branches[index] ?? null;
      if (program !== null) {
        cond.branch = cond.scope === undefined ? this.branch(program, k) : cond.scope.build(`b${index}`, () => this.branch(program, k));
      }
    }
    if (cond.branch !== null) {
      const delta = this.page.opened - before;
      if (delta > 0) {
        this.childOpened += delta;
        (this.openKids ??= []).push(cond.branch);
      }
    }
    return cond.branch?.html ?? '';
  }

  /** A view of `program`, which reads what it shows from the scope it was made in. */
  private branch(program: TextProgram, k: number): TextView {
    const view = new TextView(ownerIn(this.owner, this.within(k)), this.page);
    const given = this.inBranches?.[k];
    if (given !== undefined) {
      this.inBranches![k] = undefined;
      view.sites = given;
    }
    view.evaluate(() => {
      const print = program(view);
      view.again = () => { view.html = print(NO_VALUES); };
      view.again();
    });
    return view;
  }

  /** A selector whose value waited for data shows its pending UI, and is asked again. */
  choice<T extends { readonly index: number; readonly value?: unknown }>(chosen: T): T {
    if (presentationOf(chosen.value) !== undefined) {
      this.open = true;
      this.ownOpen = true;
    }
    return chosen;
  }

  // Compiled lists and leaves ----------------------------------------------------------------

  /** A compiled row list at hole `k` whose rows never hold an instance: each is only its HTML. */
  flatList(k: number, key: RowKey | null, flat: FlatRow): TextList {
    return this.list(k, key, null, null, flat);
  }

  /**
   * The rows of a compiled row list at hole `k` (`emitRowList`). `capture` gives a leaf component's
   * props from an item; without it a row's program takes the item and its index. A row its `flat`
   * program can write holds no instance; another is kept by its key.
   */
  list(
    k: number, key: RowKey | null, program: TextProgram | null, capture: RowCapture | null, flat: FlatRow | FlatProgram | null,
  ): TextList {
    let plan: TextPlan | null = null;
    let suffix = '';
    return new TextList(this.page, (given, from, parts) => {
      const { page } = this;
      const slot = this.slotAt(k);
      const { scope } = slot;
      const items = listOf(given, from);
      const namespace = this.within(k);
      if (flat !== null && plan === null) {
        plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
        suffix = `${plan.roots[0]!}-->`;
      }

      const kept = slot.rows === null ? null : new KeptRows(slot.rows);
      const head = scope?.first('r');
      const length = readListLength(items);
      let startIndex = 0;
      let last = -1;
      let html = '';
      let rows: TextRow[] | null = null;
      let owner: RenderOwner | null = null;
      if (flat !== null && kept === null && capture === null && length > 0) {
        const flatRow = flat as FlatRow;
        const flatPlan = plan!;
        const oneNode = flatPlan.oneNode;
        let wroteFlat = false;
        let bailedIdentity: Identity | undefined;
        let bailedItemKey: unknown = undefined;
        let bailed = false;
        this.left = null;
        this.from = 0;
        this.scratchCount = 0;
        this.scratchSites ??= [];
        this.flatActive = true;
        try {
          if (head === undefined) {
            for (let index = 0; index < length; index++) {
              if (!from && !(index in items)) continue;
              const item = items[index];
              const itemKey = key === null ? undefined : key(item, index);
              bailedIdentity = convertsItself(itemKey) ? identityOf(itemKey, index) : undefined;
              this.scratchCount = 0;
              const written = flatRow.print(flatPlan, item, index);
              if (written === null) {
                startIndex = index;
                bailedItemKey = itemKey;
                bailed = true;
                break;
              }
              html += written;
            }
          } else {
            for (let index = 0; index < length; index++) {
              if (!from && !(index in items)) continue;
              const item = items[index];
              const itemKey = key === null ? undefined : key(item, index);
              bailedIdentity = convertsItself(itemKey) ? identityOf(itemKey, index) : undefined;
              this.scratchCount = 0;
              const written = flatRow.print(flatPlan, item, index);
              if (written === null) {
                startIndex = index;
                bailedItemKey = itemKey;
                bailed = true;
                break;
              }
              html += (last === index - 1 && last !== -1 && oneNode ? NEXT_ROW : `${head}${index}${suffix}`) + written;
              last = oneNode ? index : -1;
              wroteFlat = true;
            }
          }
        } finally {
          this.flatActive = false;
        }
        if (wroteFlat) page.numbers!.cloned = true;
        if (!bailed) {
          parts.push(html);
          slot.rows = null;
          return;
        }
        // Materialize `Left` from scratch sites for the bailed row and continue with general loop.
        if (this.scratchCount > 0) {
          const left = this.left ??= new Left();
          const pool = this.scratchSites!;
          for (let i = 0; i < this.scratchCount; i++) {
            left.sites.push(pool[i]!);
            pool[i] = new TextSite();
          }
        }
        owner = ownerIn(this.owner, namespace);
        rows = [];
        const item = items[startIndex];
        const values = [item, startIndex];
        const reads = pauseReads(page.tracking);
        const { opened, nested } = page;
        const left = this.left;
        const make = () => new ProgramEntry(program!, values, owner!, page, left);
        const entry = scope === undefined ? make() : scope.build(`r${startIndex}`, make, last !== -1 && last === startIndex - 1);
        const row: TextRow = { identity: bailedIdentity ?? identityOf(bailedItemKey, startIndex), number: startIndex, program: null, entry };
        page.nested = nested + page.opened - opened;
        resumeReads(page.tracking, reads);
        parts.push(html, entry.view);
        html = '';
        last = entry.view.oneNode ? row.number : -1;
        rows.push(row);
        startIndex++;
      }
      if (rows === null) rows = [];
      if (owner === null) owner = ownerIn(this.owner, namespace);
      const numbers = slot.rows === null || scope === undefined ? null : new RowNumbers(slot.rows, scope, '', length);
      for (let index = startIndex; index < length; index++) {
        if (!from && !(index in items)) continue;
        const item = items[index];
        // The authored key runs once for each item, before its row.
        const itemKey = key === null ? undefined : key(item, index);
        const captured = capture === null ? null : capture(item, index);
        // A row that has an instance keeps it; skip `identityOf` when no kept rows exist and the row prints flat.
        let identity = kept === null && !convertsItself(itemKey) ? undefined : identityOf(itemKey, index);
        let row = kept === null ? undefined : kept.take(identity!);
        if (flat !== null && row === undefined) {
          const written = this.flatly(flat, plan!, captured, item, index, 0);
          if (written !== null) {
            if (head === undefined) {
              html += written;
              continue;
            }
            const number = numbers?.at(index) ?? index;
            html += (last === number - 1 && last !== -1 && plan!.oneNode ? NEXT_ROW : `${head}${number}${suffix}`) + written;
            last = plan!.oneNode ? number : -1;
            page.numbers!.cloned = true;
            continue;
          }
        }
        const values = captured ?? [item, index];
        // What an instance reads is its own to follow, without the list.
        const reads = pauseReads(page.tracking);
        const { opened, nested } = page;
        if (row === undefined) {
          const left = flat === null ? null : this.left;
          const make = () => new ProgramEntry(program!, values, owner, page, left);
          const number = numbers?.at(index) ?? index;
          const entry = scope === undefined ? make() : scope.build(`r${number}`, make, last !== -1 && last === number - 1);
          row = { identity: identity ?? identityOf(itemKey, index), number, program: null, entry };
        } else {
          numbers?.move(row, index);
          row.entry!.view.after(last !== -1 && last === row.number - 1);
          (row.entry as ProgramEntry).give(values);
        }
        page.nested = nested + page.opened - opened;
        resumeReads(page.tracking, reads);
        parts.push(html, row.entry!.view);
        html = '';
        last = row.entry!.view.oneNode ? row.number : -1;
        rows.push(row);
      }
      parts.push(html);
      slot.rows = rows.length > 0 ? rows : null;
      kept?.drop();
    });
  }

  /** A leaf component in place of its placeholder, numbered among this view's own (`viewLeaf`). */
  leaf(k: number, program: TextProgram, flat: FlatProgram | null, values: readonly unknown[]): string {
    const { page } = this;
    const slot = ((this.slots ??= [])[k] ??= new TextSlot(undefined)) as TextSlot;
    const { opened, nested } = page;
    if (slot.child !== null) {
      const reads = pauseReads(page.tracking);
      (slot.child as ProgramEntry).give(values);
      page.nested = nested + page.opened - opened;
      resumeReads(page.tracking, reads);
      return slot.child.view.html;
    }
    const namespace = this.within(k);
    if (flat !== null) {
      const plan = page.printer.plan(flat.template, flat.svg ? 'svg' : namespace);
      if (page.numbers !== undefined) slot.taken ??= page.numbers.place(this.inside(k), flat.sites + 1);
      const html = this.flatly(flat, plan, values, undefined, 0, slot.taken?.count ?? 0);
      if (html !== null) {
        if (page.numbers === undefined || slot.taken === null) return slot.html = html;
        page.numbers.cloned = true;
        slot.mark ??= `<!--${page.numbers.at(slot.taken, () => page.numbers!.claim())}${plan.roots[0]!}-->`;
        return slot.html = slot.mark + html;
      }
    }
    const left = flat === null ? null : this.left;
    const mount = () => slot.child = new ProgramEntry(program, values, ownerIn(this.owner, namespace), page, left);
    const reads = pauseReads(page.tracking);
    if (page.numbers === undefined) mount();
    else if (slot.taken !== null) page.numbers.at(slot.taken, mount);
    else page.numbers.follow(this.inside(k), mount);
    page.nested = nested + page.opened - opened;
    resumeReads(page.tracking, reads);
    return slot.child!.view.html;
  }

  /** What `leaf` showed at hole `k`, whose guard found nothing changed. */
  leafAgain(k: number): string {
    const slot = this.slots![k] as TextSlot;
    return slot.child === null ? slot.html : slot.child.view.toString();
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
    const { slots, routeRuns, conds, fused, held, kids } = this;
    if (this.ended) return;
    this.ended = true;
    this.release();
    if (slots !== null) {
      for (const slot of slots) if (slot instanceof TextSlot) endSlot(slot, errors);
    }
    if (routeRuns !== null) {
      for (const run of routeRuns) {
        if (run === undefined) continue;
        if (run.slot !== null) endSlot(run.slot, errors);
        if (run.multi !== null) for (const entry of run.multi.values()) endSlot(entry.slot, errors);
      }
    }
    endKids(kids, errors);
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
    this.routeRuns = null;
    this.kids = null;
    this.conds = null;
    this.fused = null;
    this.held = null;
    this.sites = null;
    this.scratchSites = null;
    this.openKids = null;
  }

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
  /**
   * Its setup or a derivation read data that had not come. A derivation runs again only once that
   * changed, so from here on the view is evaluated again whenever some came, to let it look.
   */
  private waited = false;
  private openedAt = 0;
  private waiting: (() => boolean)[] | null = null;
  private waitAdded = 0;
  private prevWaitReceiver: { addWait(check: () => boolean): void } | null = null;

  constructor(
    readonly id: string, readonly parent: string | null, page: TextPage, readonly namespace: 'html' | 'svg' | undefined,
  ) {
    super(NO_OWNER, page);
    this.owner = this;
    this.batch = new TextWrites(this);
    if (page.made !== null) page.made.push(this);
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
    if (this.receiving) return;
    this.page.writer = this.id;
    advanceWriteEpoch();
  }

  mount(component: TextComponent, cell: PropsCell): void {
    this.evaluate(() => {
      this.build();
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
      this.build();
      this.textRoot(true);
      this.again = () => {
        this.build();
        write(scope.enter());
      };
      write(scope.enterSetup(this));
    });
  }

  /** What an update runs before it prints. Whether what it holds may have been edited (`emitTextComponent`). */
  begin(): boolean {
    this.build();
    return this.edited;
  }

  addWait(check: () => boolean): void {
    this.waitAdded++;
    (this.waiting ??= []).push(check);
  }

  private build(): void {
    this.building = true;
    this.openedAt = this.page.opened;
    this.waitAdded = 0;
    this.prevWaitReceiver = this.page.waitReceiver;
    this.page.waitReceiver = this;
  }

  /** Prints: from here on a write of its state, from a child or a site, makes it out of date. */
  write(print: () => string): void {
    this.building = false;
    this.page.waitReceiver = this.prevWaitReceiver;
    this.prevWaitReceiver = null;
    if (this.page.opened - this.openedAt > this.waitAdded) this.waited = true;
    if (this.waiting !== null) {
      let keep = 0;
      for (let i = 0; i < this.waiting.length; i++) {
        const check = this.waiting[i]!;
        if (check()) this.waiting[keep++] = check;
      }
      if (keep === 0) this.waiting = null;
      else this.waiting.length = keep;
    }
    if (this.waited || this.waiting !== null) {
      this.ownOpen = true;
      this.open = true;
    }
    // What its own setup or derivations wrote, it is about to print. What it shows was not printed before it.
    mutationTimeOf(null);
    this.clock = this.page.clock;
    this.html = print();
  }

  /** A component with nothing to evaluate. */
  fixed(html: string): void {
    this.building = false;
    this.page.waitReceiver = this.prevWaitReceiver;
    this.prevWaitReceiver = null;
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

  override release(): void {
    super.release();
    this.waiting = null;
    this.prevWaitReceiver = null;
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
  oneNode: false,
  element: () => { throw new Error('auwla: a text has no element; this is a compiler bug'); },
  classTag: () => '',
  n: (_k, inherited) => inherited ?? 'html',
  inside: () => false,
};

/** The branch of a conditional that shows its selector's value (`valueBranch`). */
export function textBranch(read: () => unknown): TextProgram {
  return (view) => {
    view.textRoot(false);
    return () => view.root(0, read(), false, 0);
  };
}

/** In front of a server page's HTML, whose numbers are its own (`adoption.ts`, `isPageAnchor`). */
const PAGE = '<!--aw:page-->';
const NO_VALUES: readonly unknown[] = Object.freeze([]);
const NO_PROPS = Object.freeze({});
/** Stands in until a component is its own owner. */
const NO_OWNER: RenderOwner = Object.freeze({ id: '', batch: null, entity: undefined });

function nothing(): void {}

// ---------------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------------

type RowKey = (item: any, index: number) => unknown;
/** A leaf component's props, from the item its row shows. */
type RowCapture = (item: any, index: number) => readonly unknown[];
/**
 * Stands where the ordinary program has its `RowList`: the site's own `map` call gives it the items
 * (`compiler/src/features/handlers/mutations.ts`), and the site shows `html`.
 */
class TextList {
  html = '';
  /** The rows holding an instance, with the HTML between them; one string without any. */
  private parts: readonly (string | TextNode)[] = [];
  private written: WrittenRows | null = null;

  constructor(
    private readonly page: TextPage, private readonly write: (items: unknown, from: boolean, parts: (string | TextNode)[]) => void,
  ) {}

  map(items: unknown): void {
    this.given(items, false);
  }

  from(items: unknown): void {
    this.given(items, true);
  }

  private given(items: unknown, from: boolean): void {
    const parts: (string | TextNode)[] = [];
    const { clock } = this.page;
    this.write(items, from, parts);
    this.parts = parts;
    this.join((view) => view.html, clock);
  }

  /** The same items: only a row that keeps an instance can show anything else. */
  again(): void {
    const { parts, written } = this;
    if (parts.length <= 1) return;
    const html = written?.again() ?? null;
    if (html !== null) this.html = html;
    else this.join((view) => view.toString(), this.page.clock);
  }

  /** `clock`: the page's before the first of them was evaluated. */
  private join(read: (view: TextNode) => string, clock: number): void {
    const { page, parts } = this;
    let html = '';
    for (const part of parts) html += typeof part === 'string' ? part : read(part);
    this.html = html;
    this.written = parts.length > 1 ? new WrittenRows(page, clock, parts, html) : null;
  }
}

/**
 * The HTML of a list some of whose rows hold an instance, to show again. While nothing in the page was
 * written, only a row that waits for data can show anything else, so only those are asked: before
 * 2026-12-27 each round asked every row, so a page with 1,000 cards and eight requests asked 9,000.
 */
class WrittenRows {
  /** The rows that wait, once it was asked again. */
  private waiting: readonly TextNode[] | null = null;

  /** `parts`: the rows holding an instance, and the HTML between them. `clock`: the page's before they were written. */
  constructor(
    private readonly page: TextPage, private readonly clock: number, private readonly parts: readonly (string | TextNode)[],
    private html: string,
  ) {}

  /** What it shows now, or null when every row has to be asked. */
  again(): string | null {
    const { page, clock, parts } = this;
    if (page.clock !== clock || page.again || page.reads !== null) return null;
    const waiting = this.waiting ?? parts.filter((part) => typeof part !== 'string' && part.waits) as TextNode[];
    if (waiting.length === 0) return this.html;
    for (const view of waiting) {
      const { oneNode } = view;
      view.toString();
      // It wrote state another row may show, or how the row after it is numbered changed.
      if (page.clock !== clock || view.oneNode !== oneNode) return null;
    }
    this.waiting = waiting.filter((view) => view.waits);
    let html = '';
    for (const part of parts) html += typeof part === 'string' ? part : part.html;
    return this.html = html;
  }
}

/**
 * The rows of the last evaluation, taken by identity: the first left of each. Most lists keep their
 * order, so the next row is looked at first, and the rest are only indexed once one is elsewhere.
 */
class KeptRows {
  private at = 0;
  private moved: Map<Identity, TextRow[]> | null = null;

  constructor(private readonly rows: readonly TextRow[]) {}

  take(identity: Identity): TextRow | undefined {
    const { rows } = this;
    if (this.moved === null) {
      if (this.at === rows.length) return undefined;
      const next = rows[this.at]!;
      if (next.identity === identity) {
        this.at++;
        return next;
      }
      const moved = this.moved = new Map<Identity, TextRow[]>();
      for (; this.at < rows.length; this.at++) {
        const row = rows[this.at]!;
        const same = moved.get(row.identity);
        if (same === undefined) moved.set(row.identity, [row]);
        else same.push(row);
      }
    }
    return this.moved.get(identity)?.shift();
  }

  /** Ends the rows nothing took. */
  drop(): void {
    for (; this.at < this.rows.length; this.at++) dropRow(this.rows[this.at]!);
    if (this.moved !== null) for (const left of this.moved.values()) for (const row of left) dropRow(row);
  }
}

/**
 * The numbers of a list's rows. A browser numbers the rows it first makes by their place, so a row
 * whose place changed as data came takes the number of the new one (`TextNode.renumber`). One that
 * cannot, such as a row of several nodes, keeps its number, and no other row gets that. Before
 * 2026-12-27 a row put in front of the others had the number of the first, and the browser kept one
 * node of the two.
 */
class RowNumbers {
  /** The numbers of the rows that hold an instance. */
  private taken: Set<number> | null = null;
  /** Of those, the ones that stay. */
  private stay: Set<number> | null = null;
  private next = 0;

  /** `part`: what a row's number is followed by. */
  constructor(
    private readonly rows: readonly TextRow[], private readonly scope: TextScope, private readonly part: '' | 'v',
    private readonly length: number,
  ) {}

  /** The number of a row at `place` that has none. */
  at(place: number): number {
    if (this.taken === null) {
      this.taken = new Set();
      for (const row of this.rows) if (holdsInstance(row)) this.taken.add(row.number);
    }
    return this.taken.has(place) && this.staying.has(place) ? this.next++ : place;
  }

  /** Gives `row`, which is at `place` now, its number. */
  move(row: TextRow, place: number): void {
    if (row.number === place || this.staying.has(row.number)) return;
    const number = this.at(place);
    if (row.entry!.view.renumber(this.name(row.number), this.name(number))) row.number = number;
  }

  private name(number: number): string {
    return this.scope.part(`r${number}${this.part}`);
  }

  private get staying(): Set<number> {
    if (this.stay !== null) return this.stay;
    const stay = this.stay = new Set<number>();
    this.next = this.length;
    for (const row of this.rows) {
      this.next = Math.max(this.next, row.number + 1);
      if (holdsInstance(row) && !(row.entry !== null && row.entry.view.renumber(this.name(row.number)))) stay.add(row.number);
    }
    return stay;
  }
}

function holdsInstance(row: TextRow): boolean {
  return row.entry !== null || row.slot !== undefined;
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

function sameValues(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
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
  if (region.nodes !== null) for (const node of region.nodes) if (!((node as unknown) instanceof TextNode)) return true;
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
