/**
 * The devtools, as an Auwla application of their own (`wiki4/`). A corner button turns them on
 * (`Alt A`; `Esc` turns them off), the part under the pointer is outlined and named, and a click
 * selects it and opens the Inspect panel. Record (`R`) lets the page have its clicks and lists each
 * turn in the Turns tab (`record.ts`), lighting up what changed.
 *
 * They run in a separate application runtime, inside a shadow root (`index.ts`): the page's
 * updates and theirs never share a batch, and the page's styles and theirs never meet. Looking at
 * the page never runs its code (`describe.ts`).
 */
import type { InspectedComponent, SiteNote } from '@auwla/runtime/hot';
import { describe, fields } from './describe';
import { elementOf, current, named, where } from './sites';
import { act, changersOf, serverReadsFor, type Changer, type ServerRead } from './changers';
import { record, type Change, type Turn } from './record';
import { callHint, callKind, callText, draftOf, listenServer, liveReads, simulate, stepText, type ServerEvent } from './server';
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

/** A numbered mark at the top right of a control. */
function pin(box: Box | null): string {
  return box === null ? 'display: none' : `display: flex; left: ${Math.max(0, box.left + box.width - 10)}px; top: ${Math.max(0, box.top - 10)}px`;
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
  // Recording (`record.ts`): while it runs, clicks go to the page, and each turn is listed.
  let recording = false;
  let turns = [] as readonly Turn[];
  let tab = 'inspect' as 'inspect' | 'turns' | 'server';
  // What the page and the server said to each other, newest first (`server.ts`).
  let traffic = [] as readonly ServerEvent[];
  // What the last turn changed, lit up on the page for a moment.
  let lit = [] as readonly Element[];
  // The panel: open or not, where it was dragged to (`null`: along the right side), and the drag
  // in progress: where the pointer holds it.
  let panel = false;
  let floating = null as { left: number; top: number } | null;
  let dragging = null as { offsetX: number; offsetY: number; width: number } | null;
  // Asking the person to act (slice 6): the control "Do it for me" uses once the recorder listens.
  let action = null as Changer | null;

  const stop = () => { recording = false; };
  const startRecording = () => {
    tab = 'turns';
    panel = true;
    recording = true;
  };
  const toggleRecording = () => {
    if (recording) stop();
    else startRecording();
  };
  const turnOn = () => { on = true; };
  const turnOff = () => {
    stop();
    on = false;
    hovered = null;
    selected = null;
    panel = false;
  };
  const clear = () => {
    selected = null;
    if (tab === 'inspect') panel = false;
  };
  const close = () => {
    selected = null;
    panel = false;
  };
  const togglePanel = () => { panel = !panel; };
  const clearTurns = () => {
    turns = [];
    lit = [];
  };
  /** Hold the panel by its tabs bar, where the pointer is on it; a double click puts it back. */
  const grab = (event: PointerEvent) => {
    if ((event.target as Element).closest('button') !== null) return;
    const box = (event.currentTarget as Element).closest('.panel')!.getBoundingClientRect();
    event.preventDefault();
    dragging = { offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, width: box.width };
  };
  const dock = () => { floating = null; };
  /** Each turn, newest first; what it changed is lit up. */
  const recorded = (turn: Turn) => {
    turns = [turn, ...turns].slice(0, 100);
    lit = turn.changes.flatMap((change) => change.element === null ? [] : [change.element]);
  };

  /** The page element an event happened on, or `null` when it was on the devtools themselves. */
  const pageTarget = (event: Event): Element | null => {
    if (event.composedPath().includes(settings.host)) return null;
    const target = event.target as Node | null;
    return target !== null && target.nodeType === 1 ? target as Element : null;
  };
  const onPointerMove = (event: Event) => {
    if (on) hovered = pageTarget(event);
  };
  const onClick = (event: Event) => {
    // While recording, using the page is the point: its clicks are its own.
    if (!on || recording) return;
    const target = pageTarget(event);
    if (target === null) return;
    // Selecting is not using the page: the app does not see this click.
    event.preventDefault();
    event.stopPropagation();
    selected = target;
    tab = 'inspect';
    panel = true;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey && event.code === 'KeyA') {
      event.preventDefault();
      if (on) turnOff();
      else turnOn();
      return;
    }
    if (!on) return;
    // `R` records and stops, `V` selects, `P` shows the panel, unless the person is typing.
    const target = event.target as Element | null;
    const typing = target !== null && (target.closest?.('input, textarea, select, [contenteditable]') ?? null) !== null;
    const plain = !typing && !event.altKey && !event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();
    if (plain && key === 'r') {
      event.preventDefault();
      toggleRecording();
    } else if (plain && key === 'v') {
      event.preventDefault();
      stop();
    } else if (plain && key === 'p') {
      event.preventDefault();
      togglePanel();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (recording) stop();
      else if (selected !== null) clear();
      else turnOff();
    }
  };
  const onMove = () => { frame++; };

  // The page-wide listeners, for as long as the devtools are mounted (`$effect`, `docs-next/effects.md`).
  $effect(() => {
    const document = settings.document;
    const view = document.defaultView!;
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
  });

  // The page's requests and live updates, for as long as the devtools run.
  $effect(() => listenServer((event) => {
    // The server's page-following steps (other tabs opening and closing) are not this page's traffic.
    if (event.type === 'server' && (event.event === 'subscribe' || event.event === 'unsubscribe')) return;
    const newest = traffic[0];
    if (event.type === 'server' && newest?.type === 'server' && newest.text === event.text) {
      traffic = [{ ...newest, count: newest.count + 1 }, ...traffic.slice(1)];
      return;
    }
    const known = event.type === 'call' && traffic.some((entry) => entry.type === 'call' && entry.id === event.id);
    traffic = known
      ? traffic.map((entry) => entry.type === 'call' && entry.id === event.id ? event : entry)
      : [event, ...traffic].slice(0, 200);
  }));

  // While recording, the recorder runs; turning it off, or leaving, stops it.
  $effect(() => {
    if (!recording) return;
    return record(recorded);
  });

  // "Do it for me": the control is used once the recorder above listens, so its turn is recorded.
  $effect(() => {
    if (!recording || action === null) return;
    const chosenAction = action;
    action = null;
    act(chosenAction);
  });

  // What the last turn changed stays lit for a moment.
  $effect(() => {
    if (lit.length === 0) return;
    const timer = setTimeout(() => { lit = []; }, 1500);
    return () => clearTimeout(timer);
  });

  // While the panel is held, it follows the pointer until it is let go.
  $effect(() => {
    if (dragging === null) return;
    const view = settings.document.defaultView!;
    const { offsetX, offsetY, width } = dragging;
    const move = (event: PointerEvent) => {
      floating = {
        left: Math.min(Math.max(0, event.clientX - offsetX), Math.max(0, view.innerWidth - width)),
        top: Math.min(Math.max(0, event.clientY - offsetY), Math.max(0, view.innerHeight - 48)),
      };
    };
    const release = () => { dragging = null; };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', release);
    return () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', release);
    };
  });

  // A part the page removed is no longer there to show.
  const target = on ? present(hovered, frame) : null;
  const chosen = on ? present(selected, frame) : null;
  const hoverBox = measure(target, frame);
  const hoveredComponent = inspect(target, frame);
  const selectedComponent = inspect(chosen, frame);
  const selectedBox = measure(chosen, frame);
  // What can change the selected part, marked on the page, read again as the page changes.
  const changers = changersOf(chosen, frame, traffic);
  const serverReads = serverReadsFor(chosen, frame, traffic);
  // Asked from Inspect, the selection stays selected and Inspect stays open: what it reads shows
  // the new values, and the Turns tab counts each turn (the selection used to be dropped).
  const askToRecord = () => { recording = true; };
  const doIt = (changer: Changer) => {
    action = changer;
    recording = true;
  };

  return (
    <div class="root">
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
          {lit.map((element) => <div class="box lit" style={place(measure(present(element, frame), frame))}></div>)}
          {changers.map((changer, index) => <div class="mark" style={pin(measure(present(changer.element, frame), frame))}>{String(index + 1)}</div>)}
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
          <button class="mode" type="button" aria-pressed={recording ? 'false' : 'true'} onClick={stop}>Select <span class="key">V</span></button>
          <button class={recording ? 'mode recording' : 'mode'} type="button" aria-pressed={recording ? 'true' : 'false'} onClick={toggleRecording}>
            {recording ? 'Stop' : 'Record'} <span class="key">R</span>
          </button>
          <button class="mode" type="button" aria-pressed={panel ? 'true' : 'false'} onClick={togglePanel}>Panel <span class="key">P</span></button>
        </div>
      ) : null}
      {on ? (
        <div class="tip" role="status">
          {recording ? (
            <span class="line"><span class="dot"></span>{changers.length === 0 ? 'Recording: use the page' : 'Recording: use a marked control'} <span class="key">R</span> stop</span>
          ) : chosen === null ? (
            <span class="line">Hover to see the parts of the page <span class="key">Click</span> select <span class="key">R</span> record <span class="key">P</span> panel <span class="key">Esc</span> leave</span>
          ) : (
            <span class="line">{`${selectedComponent?.name ?? chosen.localName} selected`} <span class="key">Esc</span> clear</span>
          )}
        </div>
      ) : null}
      {on && panel ? (
        <aside class={floating === null ? 'panel' : 'panel floating'} aria-label="Devtools panel"
          style={floating === null ? '' : `left: ${floating.left}px; top: ${floating.top}px`}>
          <nav aria-label="Panels" title="Drag to move the panel; double-click to put it back" onPointerDown={grab} onDoubleClick={dock}>
            <button class="tab" type="button" aria-current={tab === 'inspect' ? 'page' : 'false'} onClick={() => { tab = 'inspect'; }}>Inspect</button>
            <button class="tab" type="button" aria-current={tab === 'turns' ? 'page' : 'false'} onClick={() => { tab = 'turns'; }}>
              {turns.length === 0 ? 'Turns' : `Turns ${turns.length}`}
            </button>
            <button class="tab" type="button" aria-current={tab === 'server' ? 'page' : 'false'} onClick={() => { tab = 'server'; }}>Server</button>
            <button class="close" type="button" onClick={close}>Close</button>
          </nav>
          {tab === 'server' ? <Server traffic={traffic} frame={frame} onClear={() => { traffic = []; }} />
            : tab === 'turns' ? <Turns turns={turns} recording={recording} traffic={traffic} onClear={clearTurns} />
            : chosen !== null && selectedBox !== null ? (
              <Inspect element={chosen} component={selectedComponent} box={selectedBox} changers={changers} serverReads={serverReads} recording={recording}
                onAct={doIt} onRecord={askToRecord} />
            )
            : <div class="body"><div class="empty">{selected === null ? 'Click a part of the page to inspect it.' : 'The part you selected is no longer on the page.'}</div></div>}
        </aside>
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

interface Target { readonly where: string; readonly now: string; readonly code: string }
interface Read { readonly name: string; readonly kind: string; readonly from: readonly string[]; readonly targets: readonly Target[] }
interface Listen { readonly on: string; readonly events: readonly string[] }

/**
 * The state the sites read, one row per name (`count`, `form.pending`), each with where it shows
 * and what is there now. A site whose reads were not noted is listed by its code.
 */
function readsIn(notes: readonly SiteNote[]): Read[] {
  const byName = new Map<string, Read & { targets: Target[] }>();
  for (const note of notes) {
    if (note.kind === 'event') continue;
    const target = { where: where(note), now: current(note), code: note.code };
    for (const read of note.reads.length === 0 ? [{ name: note.code, kind: '', from: [] as readonly string[] }] : note.reads) {
      let entry = byName.get(read.name);
      if (entry === undefined) byName.set(read.name, entry = { name: read.name, kind: read.kind, from: read.from, targets: [] });
      if (!entry.targets.some((other) => other.where === target.where && other.code === target.code)) entry.targets.push(target);
    }
  }
  return [...byName.values()];
}

/** The elements that listen, each with the events it listens to (not the code a listener runs). */
function listensIn(notes: readonly SiteNote[]): Listen[] {
  const listens: { element: Element | null; on: string; events: string[] }[] = [];
  for (const note of notes) {
    if (note.kind !== 'event') continue;
    const element = elementOf(note);
    let entry = listens.find((other) => other.element === element);
    if (entry === undefined) listens.push(entry = { element, on: named(element), events: [] });
    if (!entry.events.includes(note.name)) entry.events.push(note.name);
  }
  return listens.map(({ on, events }) => ({ on, events }));
}

function Inspect(props: {
  element: Element; component: InspectedComponent | null; box: Box;
  changers: readonly Changer[]; serverReads: readonly ServerRead[]; recording: boolean; onAct: (changer: Changer) => void; onRecord: () => void;
}) {
  const names = lineage(props.component);
  const shown = fields(props.component?.props);
  // Read again whenever the panel updates, which every page update makes it do (`frame`).
  const notes = settings.inspector.sitesWithin(props.element);
  const reads = readsIn(notes);
  const listens = listensIn(notes);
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
              <div class="read">
                <div class="name-line">
                  {read.kind === '' ? null : <span class="kind">{read.kind}</span>}
                  <span class="mono name">{read.name}</span>
                  {read.from.length === 0 ? null : <span class="mono from">{`← ${read.from.join(', ')}`}</span>}
                </div>
                {read.targets.map((target) => (
                  <div class="target" title={target.code}>
                    <span>{`→ ${target.where}`}</span>
                    <span class="mono now">{target.now}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
        <section>
          <h2>What can change it</h2>
          <div class="card">
            {props.changers.length === 0 && props.serverReads.length === 0 ? (
              <div class="empty">Nothing on the page changes it: it may change from the server or a timer.</div>
            ) : null}
            {props.serverReads.map((read) => (
              <div class="changer">
                <span class="kind">server</span>
                <div class="what">
                  <div class="mono">{read.name}</div>
                  <div class="sub">{read.live.length === 0 ? 'read from the server' : `sends live updates of ${read.live.join(', ')}`}</div>
                </div>
              </div>
            ))}
            {props.changers.map((changer, index) => (
              <div class="changer">
                <span class="pin">{String(index + 1)}</span>
                <div class="what">
                  <div>{changer.label}</div>
                  <div class="mono sub">{`on${changer.event} · changes ${changer.changes.join(', ')}`}</div>
                </div>
                {changer.doable ? <button class="do" type="button" onClick={() => props.onAct(changer)}>Do it for me</button> : null}
              </div>
            ))}
          </div>
          {props.recording ? null : <button class="record-now" type="button" onClick={props.onRecord}>Start recording, then use the page</button>}
        </section>
        {listens.length === 0 ? null : (
          <section>
            <h2>What it listens to</h2>
            <div class="card">
              {listens.map((listen) => (
                <div class="read">
                  <div>{listen.on}</div>
                  <div class="target"><span class="mono events">{`events: [${listen.events.map((name) => `on${name}`).join(', ')}]`}</span></div>
                </div>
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
  );
}

/** How a change reads: `"coun 10" → "coun 11"`, or that a part was added or removed. */
function values(change: Change): string {
  if (change.kind === 'added') return change.after === '' ? 'added' : `added ${change.after}`;
  if (change.kind === 'removed') return change.before === '' ? 'removed' : `removed (was ${change.before})`;
  return `${change.before} → ${change.after}`;
}

/** The recorded turns, newest first: the event on top, and below it, in order, what followed. */
function Turns(props: { turns: readonly Turn[]; recording: boolean; traffic: readonly ServerEvent[]; onClear: () => void }) {
  return (
    <div class="body">
      {props.turns.length === 0 ? (
        <div class="empty">{props.recording ? 'Use the page: each change it makes is listed here.' : 'Press Record (R), then use the page.'}</div>
      ) : (
        <div class="turns-head">
          <span class="sub">{props.turns.length === 1 ? '1 turn' : `${props.turns.length} turns`}</span>
          <button class="clear" type="button" onClick={props.onClear}>Clear</button>
        </div>
      )}
      {props.turns.map((turn) => (
        <section class="turn">
          <div class="turn-head">
            <span class="trigger">{turn.trigger}</span>
            {turn.ms === null ? null : <span class="mono sub">{`${turn.ms} ms`}</span>}
          </div>
          {turn.detail === null ? null : <div class="sub detail">{turn.detail}</div>}
          <ol class="timeline">
            {turn.server.map((call) => (
              <li class="step">
                <span class="kind">{callKind(call, [...turn.live, ...props.traffic])}</span>
                <span class="what">
                  <span class="mono">{callText(call)}</span>
                  {call.updates.length === 0 ? null : <span class="sub">{`updates ${call.updates.join(', ')}`}</span>}
                  {callHint(call) === null ? null : <span class="hint">{callHint(call)}</span>}
                </span>
              </li>
            ))}
            {turn.backend.map((step) => (
              <li class="step"><span class="kind">server</span><span class="what"><span>{stepText(step)}</span></span></li>
            ))}
            {turn.live.map((update) => (
              <li class="step">
                <span class="kind">live</span>
                <span class="what">
                  {update.simulated
                    ? <span><span class="mono name">made-up value</span><span class="sub">{` sent to ${update.name}, this page only`}</span></span>
                    : <span><span class="mono name">{update.key}</span><span class="sub">{` sent to ${update.name}`}</span></span>}
                </span>
              </li>
            ))}
            {turn.changed.map((entry) => (
              <li class="step">
                <span class="kind">{entry.kind === '' ? 'changed' : entry.kind}</span>
                <span class="what">
                  <span>
                    <span class="mono name">{entry.name}</span>
                    {entry.from.length === 0 ? null : <span class="mono from">{` ← ${entry.from.join(', ')}`}</span>}
                    <span class="sub">{` in ${entry.component}`}</span>
                  </span>
                </span>
              </li>
            ))}
            {turn.reran.length === 0 ? null : (
              <li class="step"><span class="kind">ran</span><span class="what">{turn.reran.join(', ')}</span></li>
            )}
            {turn.changes.length === 0 ? (
              <li class="step"><span class="kind">page</span><span class="what">nothing changed</span></li>
            ) : turn.changes.map((change) => (
              <li class="step">
                <span class="kind">page</span>
                <span class="what">
                  <span>{`${change.where} `}<span class="mono name">{change.reads}</span></span>
                  <span class="mono values">{values(change)}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** What the page and its server said to each other, newest first: calls, live updates, the server. */
function Server(props: { traffic: readonly ServerEvent[]; frame: number; onClear: () => void }) {
  // "Simulate message": the live read being edited, its draft, and what went wrong sending it.
  let editing = null as string | null;
  let draft = '';
  let problem = null as string | null;
  const reads = readsNow(props.frame);
  const edit = (name: string) => {
    const read = reads.find((candidate) => candidate.name === name);
    editing = name;
    draft = read === undefined ? 'null' : draftOf(read);
    problem = null;
  };
  const type = (event: Event) => { draft = (event.currentTarget as HTMLTextAreaElement).value; };
  const send = () => {
    if (editing === null) return;
    problem = simulate(editing, draft);
    if (problem === null) editing = null;
  };
  return (
    <div class="body">
      {reads.length === 0 ? null : (
        <section>
          <h2>Simulate message</h2>
          <div class="card">
            {reads.map((read) => (
              <div class="simulate">
                <div class="changer">
                  <span class="kind">live</span>
                  <div class="what"><div class="mono">{read.name}</div><div class="sub">A made-up value, to this page only</div></div>
                  <button class="do" type="button" onClick={() => edit(read.name)}>Simulate…</button>
                </div>
                {editing === read.name ? (
                  <div class="draft">
                    <textarea class="mono" spellcheck={false} value={draft} onInput={type}></textarea>
                    {problem === null ? null : <div class="hint">{problem}</div>}
                    <div class="draft-actions">
                      <button class="do" type="button" onClick={() => { editing = null; }}>Cancel</button>
                      <button class="record-now send" type="button" onClick={send}>Send to this page</button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}
      {props.traffic.length === 0 ? (
        <div class="empty">No requests yet. Calls to server functions and live updates show here.</div>
      ) : (
        <div class="turns-head">
          <span class="sub">{props.traffic.length === 1 ? '1 message' : `${props.traffic.length} messages`}</span>
          <button class="clear" type="button" onClick={props.onClear}>Clear</button>
        </div>
      )}
      {props.traffic.length === 0 ? null : (
        <div class="card">
          {props.traffic.map((event) => <ServerRow event={event} traffic={props.traffic} />)}
        </div>
      )}
    </div>
  );
}

/** The live reads on the page, read again at each `frame`. */
function readsNow(_frame: number) {
  return liveReads();
}

/** One message: an update, a live read or a plain call; a live update the page got; the server's own step. */
function ServerRow(props: { event: ServerEvent; traffic: readonly ServerEvent[] }) {
  const event = props.event;
  if (event.type === 'live') {
    return (
      <div class="server-row">
        <span class="kind">live</span>
        <span class="what">
          {event.simulated
            ? <span><span class="mono name">made-up value</span><span class="sub">{` sent to ${event.name}, this page only`}</span></span>
            : <span><span class="mono name">{event.key}</span><span class="sub">{` sent to ${event.name}`}</span></span>}
          {event.revision === null ? null : <span class="sub">{`revision ${event.revision}`}</span>}
        </span>
      </div>
    );
  }
  if (event.type === 'server') {
    return (
      <div class="server-row">
        <span class="kind">server</span>
        <span class="what"><span>{stepText(event)}</span></span>
      </div>
    );
  }
  const hint = callHint(event);
  return (
    <div class="server-row">
      <span class="kind">{event.transport === 'call' ? callKind(event, props.traffic) : event.transport}</span>
      <span class="what">
        <span class="mono">{callText(event)}</span>
        {event.updates.length === 0 ? null : <span class="sub">{`updates ${event.updates.join(', ')}`}</span>}
        {hint === null ? null : <span class="hint">{hint}</span>}
      </span>
    </div>
  );
}
