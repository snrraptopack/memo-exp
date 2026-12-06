/**
 * The devtools, as an Auwla application of their own (`wiki4/`). Slice 1: a corner button turns
 * them on (`Alt A`; `Esc` turns them off), the part under the pointer is outlined and named, and a
 * click selects it and opens the Inspect panel.
 *
 * They run in a separate application runtime, inside a shadow root (`index.ts`): the page's
 * updates and theirs never share a batch, and the page's styles and theirs never meet. Looking at
 * the page never runs its code (`describe.ts`).
 */
import type { InspectedComponent, SiteNote } from '@auwla/runtime/hot';
import { describe, fields } from './describe';
import { settings } from './settings';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where `element` is on screen now. `frame` is read so a scroll or a resize measures again. */
function measure(element: Element | null, _frame: number): Box | null {
  if (element === null) return null;
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** The box around a component's root elements. */
function around(component: InspectedComponent | null, frame: number): Box | null {
  if (component === null) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of component.nodes) {
    if (node.nodeType !== 1) continue;
    const box = measure(node as Element, frame)!;
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.left + box.width);
    bottom = Math.max(bottom, box.top + box.height);
  }
  return left === Infinity ? null : { left, top, width: right - left, height: bottom - top };
}

/** `element`, while it is on the page. `frame` is read so a page update looks again. */
function present(element: Element | null, _frame: number): Element | null {
  return element !== null && element.isConnected ? element : null;
}

/** The component that made `element`, read again at each `frame`. */
function inspect(element: Element | null, _frame: number): InspectedComponent | null {
  return element === null ? null : settings.inspector.componentAt(element);
}

function place(box: Box | null): string {
  return box === null ? 'display: none'
    : `display: block; left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px`;
}

function size(element: Element, box: Box): string {
  return `${element.localName} · ${Math.round(box.width)} × ${Math.round(box.height)}`;
}

/** The names from the root component down to `component`. */
function lineage(component: InspectedComponent | null): string[] {
  const names: string[] = [];
  for (let current = component; current !== null && names.length < 12;) {
    names.unshift(current.name);
    current = current.parent === null ? null : settings.inspector.inspectComponent(current.parent);
  }
  return names;
}

function attributes(element: Element): { readonly name: string; readonly value: string }[] {
  return [...element.attributes].slice(0, 8).map((attribute) => ({ name: attribute.name, value: describe(attribute.value) }));
}

export function Devtools() {
  let on = false;
  // Written by the page-wide listeners below: typed wide, as TypeScript sees no write here.
  let hovered = null as Element | null;
  let selected = null as Element | null;
  // Moves on scroll, on resize and after each update of the page, so every box is measured and
  // every component read again: the panel follows the page.
  let frame = 0;

  const turnOn = () => { on = true; };
  const turnOff = () => {
    on = false;
    hovered = null;
    selected = null;
  };
  const clear = () => { selected = null; };

  /** The page element an event happened on, or `null` when it was on the devtools themselves. */
  const pageTarget = (event: Event): Element | null => {
    if (event.composedPath().includes(settings.host)) return null;
    const target = event.target as Node | null;
    return target !== null && target.nodeType === 1 ? target as Element : null;
  };

  /** The page-wide listeners, for as long as the devtools are mounted. */
  const listen = () => {
    const document = settings.document;
    const view = document.defaultView!;
    const onPointerMove = (event: Event) => {
      if (on) hovered = pageTarget(event);
    };
    const onClick = (event: Event) => {
      if (!on) return;
      const target = pageTarget(event);
      if (target === null) return;
      // Selecting is not using the page: the app does not see this click.
      event.preventDefault();
      event.stopPropagation();
      selected = target;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.code === 'KeyA') {
        event.preventDefault();
        if (on) turnOff();
        else turnOn();
        return;
      }
      if (!on || event.key !== 'Escape') return;
      event.preventDefault();
      if (selected !== null) clear();
      else turnOff();
    };
    const onMove = () => { frame++; };
    const stopFollowing = settings.inspector.onCommit((application) => {
      if (application !== settings.application) onMove();
    });
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    view.addEventListener('scroll', onMove, true);
    view.addEventListener('resize', onMove);
    return () => {
      stopFollowing();
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      view.removeEventListener('scroll', onMove, true);
      view.removeEventListener('resize', onMove);
    };
  };

  // A part the page removed is no longer there to show.
  const target = on ? present(hovered, frame) : null;
  const chosen = on ? present(selected, frame) : null;
  const hoverBox = measure(target, frame);
  const hoveredComponent = inspect(target, frame);
  const selectedComponent = inspect(chosen, frame);
  const selectedBox = measure(chosen, frame);

  return (
    <div class="root" ref={listen}>
      {on ? null : (
        <button class="launcher" type="button" title="Auwla Devtools (Alt A)" onClick={turnOn}>
          Devtools <span class="mono">Alt A</span>
        </button>
      )}
      {on ? (
        <div class="layer" aria-hidden="true">
          <div class="box parent" style={place(around(hoveredComponent, frame))}></div>
          <div class="box hover" style={place(hoverBox)}></div>
          <div class="box selected" style={place(selectedBox)}></div>
          {target !== null && hoverBox !== null ? (
            <div class="tag" style={`display: flex; left: ${Math.max(0, hoverBox.left)}px; top: ${Math.max(0, hoverBox.top - 22)}px`}>
              {hoveredComponent === null ? '' : `${hoveredComponent.name} `}
              <span class="dim">{size(target, hoverBox)}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {on ? (
        <div class="toolbar" role="toolbar" aria-label="Auwla Devtools">
          <button class="mode" type="button" aria-pressed="true">Select <span class="key">V</span></button>
        </div>
      ) : null}
      {on ? (
        <div class="tip" role="status">
          {chosen === null ? (
            <span class="line">Hover to see the parts of the page <span class="key">Click</span> select <span class="key">Esc</span> leave</span>
          ) : (
            <span class="line">{`${selectedComponent?.name ?? chosen.localName} selected`} <span class="key">Esc</span> clear</span>
          )}
        </div>
      ) : null}
      {chosen !== null && selectedBox !== null ? (
        <Inspect element={chosen} component={selectedComponent} box={selectedBox} onClose={clear} />
      ) : null}
    </div>
  );
}

/** `./src/App.tsx:12`, or the file alone when the line is not known. */
function location(component: InspectedComponent): string {
  return component.line === null ? component.file : `${component.file}:${component.line}`;
}

interface EditorNotice {
  location: string;
  message: string;
  vscode: string | null;
}

/** Where a site writes, in words: `text in <span>`, `class on <li>`, `click on <button>`. */
function target(note: SiteNote): string {
  const element = note.node.nodeType === 1 ? note.node as Element : note.node.parentElement;
  const tag = element === null ? '' : ` ${note.kind === 'text' ? 'in' : 'on'} <${element.localName}>`;
  if (note.kind === 'text') return `text${tag}`;
  if (note.kind === 'conditional') return 'which part shows';
  return `${note.name}${tag}`;
}

/** The sites of `kind` (`events`, or everything else), one row per piece of code. */
function grouped(notes: readonly SiteNote[], events: boolean): { readonly code: string; readonly where: string }[] {
  const byCode = new Map<string, string[]>();
  for (const note of notes) {
    if ((note.kind === 'event') !== events) continue;
    const where = byCode.get(note.code) ?? [];
    if (!where.includes(target(note))) where.push(target(note));
    byCode.set(note.code, where);
  }
  return [...byCode].map(([code, where]) => ({ code, where: where.join(', ') }));
}

function Inspect(props: { element: Element; component: InspectedComponent | null; box: Box; onClose: () => void }) {
  const names = lineage(props.component);
  const shown = fields(props.component?.props);
  // Read again whenever the panel updates, which every page update makes it do (`frame`).
  const notes = settings.inspector.sitesWithin(props.element);
  const reads = grouped(notes, false);
  const listens = grouped(notes, true);
  let opening = false;
  let editorNotice = null as EditorNotice | null;
  const notice = editorNotice?.location === (props.component === null ? null : location(props.component)) ? editorNotice : null;
  /** Ask the dev server to open the component's file at its line in the editor. */
  const openInEditor = async () => {
    const component = props.component;
    if (component === null) {
      return;
    }
    opening = true;
    editorNotice = null;
    const query = new URLSearchParams({ file: component.file });
    if (component.line !== null) {
      query.set('line', String(component.line));
    }
    const view = settings.document.defaultView!;
    const response = await view.fetch(`/__aw/open-in-editor?${query}`, { method: 'POST' }).catch(() => null);
    const result = response === null ? null : await response.json().catch(() => null);
    editorNotice = {
      location: location(component),
      message: typeof result?.message === 'string' ? result.message : 'This dev server could not reach the editor launcher.',
      vscode: typeof result?.vscode === 'string' && result.vscode.startsWith('vscode://file/') ? result.vscode : null,
    };
    opening = false;
  };
  return (
    <aside class="panel" aria-label="Devtools panel">
      <nav aria-label="Panels">
        <span aria-current="page">Inspect</span>
        <button class="close" type="button" onClick={props.onClose}>Close</button>
      </nav>
      <div class="body">
        {names.length === 0 ? null : (
          <div class="crumbs mono">
            {names.map((name, index) => (
              <span class={index === names.length - 1 ? 'here' : ''}>{index === 0 ? name : `› ${name}`}</span>
            ))}
          </div>
        )}
        <div class="heading">
          <div>
            <h1>{props.component?.name ?? 'Not part of a component'}</h1>
            {props.component === null ? null : <div class="sub mono">{location(props.component)}</div>}
          </div>
          {props.component === null ? null : (
            <button class="open" type="button" disabled={opening} onClick={openInEditor}>Open in editor</button>
          )}
        </div>
        {notice === null ? null : (
          <div class="sub editor-notice" role="status">
            {notice.message}
            {notice.vscode === null ? null : <a href={notice.vscode}>Open in VS Code</a>}
          </div>
        )}
        <section>
          <h2>Props</h2>
          <div class="card mono">
            {shown.length === 0 ? <div class="empty">No props</div> : shown.map((field) => (
              <div class="kv"><span>{field.name}</span><span class="value">{field.text}</span></div>
            ))}
          </div>
        </section>
        <section>
          <h2>What this part reads</h2>
          <div class="card">
            {reads.length === 0 ? <div class="empty">Nothing here changes with state</div> : reads.map((read) => (
              <div class="kv"><span class="mono">{read.code}</span><span class="value">{read.where}</span></div>
            ))}
          </div>
        </section>
        {listens.length === 0 ? null : (
          <section>
            <h2>What it listens to</h2>
            <div class="card">
              {listens.map((listen) => (
                <div class="kv"><span class="value">{listen.where}</span><span class="mono">{listen.code}</span></div>
              ))}
            </div>
          </section>
        )}
        <section>
          <h2>Element</h2>
          <div class="card mono element">
            <div>
              {`<${props.element.localName}`}
              {attributes(props.element).map((attribute) => (
                <span> <span class="attr">{attribute.name}</span>={attribute.value}</span>
              ))}
              {'>'}
            </div>
            <div class="sub">{`${Math.round(props.box.width)} × ${Math.round(props.box.height)}`}</div>
          </div>
        </section>
      </div>
    </aside>
  );
}
