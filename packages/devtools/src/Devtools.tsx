/**
 * The devtools, as an Auwla application of their own (`wiki/devtools.md`). A corner button turns them on
 * (`Alt A`; `Esc` turns them off). While picking, the part under the pointer is outlined and named, and a
 * click selects it and opens the Inspect panel. Then the page has its clicks again, until `V` picks
 * another. Record (`R`) lists each turn in the Turns tab (`record.ts`), lighting up what changed.
 *
 * Only this file is compiled by Auwla. The modules it imports are plain JavaScript, and give it records
 * that never change, marked as such (`markHandle`): nothing here is ever searched for changes. Looking at the page
 * never runs its code (`describe.ts`).
 */
import { describe } from './describe';
import { notesWithin, partAt, type Part } from './inspect';
import { act, selectionFor, type Changer, type ServerRead } from './changers';
import { followPage, type Fact } from './page';
import { lastPlace } from './places';
import { record, report, type Change, type Turn } from './record';
import { callHint, callKind, callText, exchanges, liveText, withEvents, type ServerEvent } from './server';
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
function around(part: Part | null, frame: number): Box | null {
  if (part === null) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of part.nodes) {
    if (node.nodeType !== 1) continue;
    const box = measure(node as Element, frame)!;
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.left + box.width);
    bottom = Math.max(bottom, box.top + box.height);
  }
  return left === Infinity ? null : { left, top, width: right - left, height: bottom - top };
}

/** `element`, while it is on the page. `updates` is read so a page update looks again. */
function present(element: Element | null, _updates: number): Element | null {
  return element !== null && element.isConnected ? element : null;
}

/** What the page's notes say, read again when the page updated (`updates`), and not when it was scrolled. */
const partOf = (element: Element | null, _updates: number) => partAt(element);
const selectionOf = (element: Element | null, _updates: number, traffic: readonly ServerEvent[]) => selectionFor(element, traffic);
const notesOf = (element: Element, _updates: number) => notesWithin(element);

function place(box: Box | null): string {
  return box === null ? 'display: none'
    : `display: block; left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px`;
}

/** A tag under a changed part, saying what the turn changed there. */
function label(box: Box | null): string {
  return box === null ? 'display: none' : `display: block; left: ${Math.max(0, box.left)}px; top: ${box.top + box.height + 4}px`;
}

/** A numbered mark at the top right of a control. */
function pin(box: Box | null): string {
  return box === null ? 'display: none' : `display: flex; left: ${Math.max(0, box.left + box.width - 10)}px; top: ${Math.max(0, box.top - 10)}px`;
}

function size(box: Box): string {
  return `${Math.round(box.width)} × ${Math.round(box.height)}`;
}

function attributes(element: Element): { readonly name: string; readonly value: string }[] {
  return [...element.attributes].slice(0, 8).map((attribute) => ({ name: attribute.name, value: describe(attribute.value) }));
}

export function Devtools() {
  let on = false;
  // The next click on the page picks a part. Otherwise the page has its clicks.
  let picking = false;
  // Written by the page-wide listeners below: typed wide, as TypeScript sees no write here.
  let hovered = null as Element | null;
  let selected = null as Element | null;
  // Moves after each update of the page: what its notes say is read again.
  let updates = 0;
  // Moves then too, and on scroll and on resize: every box is measured again.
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
  // Asking the person to act: the control "Do it for me" uses once the recorder listens.
  let action = null as Changer | null;
  // Review: the turn being looked at, its changes shown on the page; what copying said.
  let reviewing = null as number | null;
  let copied = null as string | null;

  const stop = () => { recording = false; };
  const stopPicking = () => {
    picking = false;
    hovered = null;
  };
  /** Choose a part of the page. A recording stops: its clicks are the page's. */
  const pick = () => {
    stop();
    picking = true;
  };
  const togglePicking = () => {
    if (picking) stopPicking();
    else pick();
  };
  const startRecording = () => {
    stopPicking();
    tab = 'turns';
    panel = true;
    recording = true;
  };
  const toggleRecording = () => {
    if (recording) stop();
    else startRecording();
  };
  const turnOn = () => {
    on = true;
    updates++;
    frame++;
    pick();
  };
  const turnOff = () => {
    stop();
    stopPicking();
    on = false;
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
    reviewing = null;
    copied = null;
  };
  /** Look at a turn: its changes are shown on the page. Again, or `null`, stops looking. */
  const review = (id: number | null) => { reviewing = id === reviewing ? null : id; };
  /** Step to the turn before (`-1`) or after (`1`) the one looked at, in the order they happened. */
  const step = (by: number) => {
    if (turns.length === 0) return;
    const order = [...turns].reverse();
    const at = order.findIndex((turn) => turn.id === reviewing);
    const next = at === -1 ? (by < 0 ? order.length - 1 : 0) : Math.min(order.length - 1, Math.max(0, at + by));
    reviewing = order[next]!.id;
  };
  const copy = async () => {
    const view = settings.document.defaultView!;
    try {
      await view.navigator.clipboard.writeText(report(turns));
      copied = 'Copied: paste it into an issue or a message.';
    } catch {
      copied = 'The browser did not allow copying here.';
    }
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
    lit = turn.changes.flatMap((change) => change.kind === 'removed' || change.element === null ? [] : [change.element]);
  };

  /** The page element an event happened on, or `null` when it was on the devtools themselves. */
  const pageTarget = (event: Event): Element | null => {
    if (event.composedPath().includes(settings.host)) return null;
    const target = event.target as Node | null;
    return target !== null && target.nodeType === 1 ? target as Element : null;
  };
  const onPointerMove = (event: Event) => {
    if (picking) hovered = pageTarget(event);
  };
  const onClick = (event: Event) => {
    if (!picking) return;
    const target = pageTarget(event);
    if (target === null) return;
    // Picking is not using the page: the app does not see this click. It has the next ones.
    event.preventDefault();
    event.stopPropagation();
    stopPicking();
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
    // `R` records and stops, `V` picks a part, `P` shows the panel, unless the person is typing.
    const target = event.target as Element | null;
    const typing = target !== null && (target.closest?.('input, textarea, select, [contenteditable]') ?? null) !== null;
    const plain = !typing && !event.altKey && !event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();
    if (plain && key === 'r') {
      event.preventDefault();
      toggleRecording();
    } else if (plain && key === 'v') {
      event.preventDefault();
      togglePicking();
    } else if (plain && key === 'p') {
      event.preventDefault();
      togglePanel();
    } else if (plain && panel && tab === 'turns' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (reviewing !== null) reviewing = null;
      else if (recording) stop();
      else if (picking && selected !== null) stopPicking();
      else if (selected !== null) clear();
      else turnOff();
    }
  };
  const onMove = () => {
    if (on) frame++;
  };
  const onFacts = (facts: readonly Fact[]) => {
    const events = facts.flatMap((fact) => fact.kind === 'server' ? [fact.event] : []);
    if (events.length > 0) traffic = withEvents(traffic, events);
    if (on && facts.some((fact) => fact.kind === 'update')) {
      updates++;
      frame++;
    }
  };

  // The page-wide listeners, for as long as the devtools are mounted (`$effect`, `docs/effects.md`).
  $effect(() => {
    const document = settings.document;
    const view = document.defaultView!;
    const stopFollowing = followPage(onFacts);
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
  const target = on ? present(hovered, updates) : null;
  const chosen = on ? present(selected, updates) : null;
  const hoverBox = measure(target, frame);
  const hoveredPart = partOf(target, updates);
  const selectedPart = partOf(chosen, updates);
  const selectedBox = measure(chosen, frame);
  // What can change the selected part, marked on the page, read again as the page changes.
  const { changers, serverReads } = selectionOf(chosen, updates, traffic);
  // Asked from Inspect, the selection stays selected and Inspect stays open: what it reads shows
  // the new values, and the Turns tab counts each turn (the selection used to be dropped).
  const askToRecord = () => {
    stopPicking();
    recording = true;
  };
  // The turn being looked at, and its changes still on the page.
  const reviewed = turns.find((turn) => turn.id === reviewing) ?? null;
  const shown = reviewed === null ? [] : spots(reviewed.changes, frame);
  const doIt = (changer: Changer) => {
    action = changer;
    askToRecord();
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
          <div class="box parent" style={place(around(hoveredPart, frame))}></div>
          <div class="box hover" style={place(hoverBox)}></div>
          <div class="box selected" style={place(selectedBox)}></div>
          {lit.map((element) => <div class="box lit" style={place(measure(present(element, frame), frame))}></div>)}
          {shown.map((spot) => <div class={spot.gone ? 'box review gone' : 'box review'} style={place(spot.box)}></div>)}
          {shown.map((spot) => <div class="review-tag" style={label(spot.box)}>{spot.tags.join('\n')}</div>)}
          {changers.map((changer, index) => <div class="mark" style={pin(measure(present(changer.element, frame), frame))}>{String(index + 1)}</div>)}
          {target !== null && hoverBox !== null ? (
            <div class="tag" style={`display: flex; left: ${Math.max(0, hoverBox.left)}px; top: ${Math.max(0, hoverBox.top - 22)}px`}>
              {hoveredPart === null ? '' : `${hoveredPart.name} `}
              <span class="dim">{`${target.localName} · ${size(hoverBox)}`}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {on ? (
        <div class="toolbar" role="toolbar" aria-label="Auwla Devtools">
          <button class="mode" type="button" aria-pressed={picking ? 'true' : 'false'} onClick={togglePicking}>Select <span class="key">V</span></button>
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
          ) : picking ? (
            <span class="line">Hover to see the parts of the page <span class="key">Click</span> select <span class="key">R</span> record <span class="key">P</span> panel <span class="key">Esc</span> leave</span>
          ) : chosen !== null ? (
            <span class="line">{`${selectedPart?.name ?? chosen.localName} selected`} <span class="key">V</span> pick another <span class="key">Esc</span> clear</span>
          ) : (
            <span class="line">The page is yours to use <span class="key">V</span> pick a part <span class="key">R</span> record <span class="key">P</span> panel <span class="key">Esc</span> leave</span>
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
          {tab === 'server' ? <Server traffic={traffic} onClear={() => { traffic = []; }} />
            : tab === 'turns' ? <Turns turns={turns} recording={recording} traffic={traffic} reviewing={reviewing} copied={copied}
              onClear={clearTurns} onReview={review} onStep={step} onCopy={copy} />
            : chosen !== null && selectedBox !== null ? (
              <Inspect element={chosen} updates={updates} part={selectedPart} size={size(selectedBox)} changers={changers} serverReads={serverReads}
                recording={recording} onAct={doIt} onRecord={askToRecord} />
            )
            : (
              <div class="body">
                <div class="empty">{selected !== null ? 'The part you selected is no longer on the page.'
                  : picking ? 'Click a part of the page to inspect it.' : 'Press Select (V), then click a part of the page.'}</div>
              </div>
            )}
        </aside>
      ) : null}
    </div>
  );
}

interface EditorNotice {
  location: string;
  message: string;
  vscode: string | null;
}

/** `size`, and not the box: a scroll moves the box at every frame, and changes nothing that this panel shows. */
function Inspect(props: {
  element: Element; updates: number; part: Part | null; size: string;
  changers: readonly Changer[]; serverReads: readonly ServerRead[]; recording: boolean; onAct: (changer: Changer) => void; onRecord: () => void;
}) {
  const names = props.part?.names ?? [];
  const shown = props.part?.props ?? [];
  const { reads, listens } = notesOf(props.element, props.updates);
  let opening = false;
  let editorNotice = null as EditorNotice | null;
  const notice = editorNotice?.location === (props.part?.location ?? null) ? editorNotice : null;
  /** Ask the dev server to open the component's file at its line in the editor. */
  const openInEditor = async () => {
    const part = props.part;
    if (part === null) {
      return;
    }
    opening = true;
    editorNotice = null;
    const query = new URLSearchParams({ file: part.file });
    if (part.line !== null) {
      query.set('line', String(part.line));
    }
    const view = settings.document.defaultView!;
    const response = await view.fetch(`/__aw/open-in-editor?${query}`, { method: 'POST' }).catch(() => null);
    const result = response === null ? null : await response.json().catch(() => null);
    editorNotice = {
      location: part.location,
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
            <h1>{props.part?.name ?? 'Not part of a component'}</h1>
            {props.part === null ? null : <div class="sub mono">{props.part.location}</div>}
          </div>
          {props.part === null ? null : (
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
            <div class="sub">{props.size}</div>
          </div>
        </section>
      </div>
  );
}

/** Where a looked-at turn's changes are shown on the page, and what each tag says. */
interface Spot {
  readonly box: Box;
  /** The part is off the page: the box is where it was (dashed). */
  readonly gone: boolean;
  readonly tags: string[];
}

/**
 * Each change at its place on the page: the part where it is now, or, once it is gone (a note
 * removed, or added and removed later), where it was when it was last seen. Changes to one part
 * share a tag, a line each.
 */
function spots(changes: readonly Change[], frame: number): Spot[] {
  const view = settings.document.defaultView!;
  const byPart = new Map<Element | Change, Spot>();
  for (const change of changes) {
    const here = change.kind === 'removed' ? null : present(change.element, frame);
    const was = here !== null || change.element === null ? null : lastPlace(change.element);
    const box = here !== null ? measure(here, frame)
      : was === null ? null
      : { left: was.left - view.scrollX, top: was.top - view.scrollY, width: was.width, height: was.height };
    if (box === null) continue;
    const gone = here === null;
    const text = !gone || change.kind === 'removed' ? values(change) : `${values(change)}, gone now`;
    const key = change.element ?? change;
    const spot = byPart.get(key);
    if (spot === undefined) byPart.set(key, { box, gone, tags: [text] });
    else spot.tags.push(text);
  }
  return [...byPart.values()];
}

/** How a change reads: `"coun 10" → "coun 11"`, or that a part was added or removed. */
function values(change: Change): string {
  if (change.kind === 'added') return change.after === '' ? 'added' : `added ${change.after}`;
  if (change.kind === 'removed') return change.before === '' ? 'removed' : `removed (was ${change.before})`;
  return `${change.before} → ${change.after}`;
}

/**
 * The recorded turns, newest first: each its event, and below it, in order, what followed. A turn
 * can be looked at (its changes shown on the page; ← → step through them), and the whole
 * recording copied as a report.
 */
function Turns(props: {
  turns: readonly Turn[]; recording: boolean; traffic: readonly ServerEvent[]; reviewing: number | null; copied: string | null;
  onClear: () => void; onReview: (id: number | null) => void; onStep: (by: number) => void; onCopy: () => void;
}) {
  let body = undefined as HTMLDivElement | undefined;
  // A new turn comes at the top: keep it in view.
  $effect(() => {
    if (body !== undefined && props.turns.length > 0) body.scrollTop = 0;
  });
  // The turn being looked at is kept in view as ← → step through the list.
  $effect(() => {
    if (body !== undefined && props.reviewing !== null) body.querySelector('.turn.reviewed')?.scrollIntoView({ block: 'nearest' });
  });
  const order = [...props.turns].reverse();
  const at = order.findIndex((turn) => turn.id === props.reviewing);
  return (
    <div class="body" ref={body}>
      {props.turns.length === 0 ? (
        <div class="empty">{props.recording ? 'Use the page: each change it makes is listed here.' : 'Press Record (R), then use the page.'}</div>
      ) : (
        <div class="review-bar">
          <div class="turns-head">
            <span class="sub">{props.turns.length === 1 ? '1 turn' : `${props.turns.length} turns · newest at the top`}</span>
            <span class="head-actions">
              <button class="clear" type="button" onClick={props.onCopy}>Copy report</button>
              <button class="clear" type="button" onClick={props.onClear}>Clear</button>
            </span>
          </div>
          {props.copied === null ? null : <div class="sub">{props.copied}</div>}
          <div class="stepper">
            <button class="clear" type="button" aria-label="Turn before" onClick={() => props.onStep(-1)}>←</button>
            <span class="track">
              {order.map((turn, index) => (
                <button class={turn.id === props.reviewing ? 'tick here' : 'tick'} type="button" title={turn.trigger}
                  aria-label={`Turn ${index + 1}: ${turn.trigger}`} onClick={() => props.onReview(turn.id)}></button>
              ))}
            </span>
            <button class="clear" type="button" aria-label="Turn after" onClick={() => props.onStep(1)}>→</button>
          </div>
          <div class="sub">{at === -1 ? 'Pick a turn, or use ← →, to see what it changed on the page.' : `Turn ${at + 1} of ${order.length}: its changes are shown on the page.`}</div>
        </div>
      )}
      {props.turns.map((turn) => (
        <section class={turn.id === props.reviewing ? 'turn reviewed' : 'turn'}>
          <div class="turn-head">
            <button class="trigger" type="button" title="Show what it changed on the page" onClick={() => props.onReview(turn.id)}>{turn.trigger}</button>
            <span class="head-actions">
              {turn.ms === null ? null : <span class="mono sub">{`${turn.ms} ms`}</span>}
            </span>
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
            {turn.live.map((update) => (
              <li class="step">
                <span class="kind">live</span>
                <span class="what"><span>{liveText(update)}</span></span>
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

/**
 * What happened with the server, newest first: one exchange per action, each a short timeline. An
 * update, then the live reads it refreshed; a live read loading, or refreshed from another page or
 * the server itself; a plain call. What the server does inside is left out.
 */
function Server(props: { traffic: readonly ServerEvent[]; onClear: () => void }) {
  // Newest first, each exchange's steps in the order they happened; a new one is kept in view.
  const list = exchanges(props.traffic);
  let body = undefined as HTMLDivElement | undefined;
  $effect(() => {
    if (body !== undefined && list.length > 0) body.scrollTop = 0;
  });
  return (
    <div class="body" ref={body}>
      {list.length === 0 ? (
        <div class="empty">Nothing yet. Updates, live reads and calls to server functions show here.</div>
      ) : (
        <div class="turns-head">
          <span class="sub">{list.length === 1 ? '1 exchange' : `${list.length} exchanges · newest at the top`}</span>
          <button class="clear" type="button" onClick={props.onClear}>Clear</button>
        </div>
      )}
      {list.map((exchange) => (
        <section class="turn">
          <ol class="timeline">
            <ServerStep event={exchange.lead} traffic={props.traffic} lead={true} />
            {exchange.follow.map((update) => <ServerStep event={update} traffic={props.traffic} lead={false} />)}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** One step of an exchange: an update or a call, or a live read loading or getting a new value. */
function ServerStep(props: { event: ServerEvent; traffic: readonly ServerEvent[]; lead: boolean }) {
  const event = props.event;
  if (event.type === 'live') {
    return (
      <li class="step">
        <span class="kind">live</span>
        <span class="what">
          <span>{liveText(event)}</span>
          {props.lead && !event.first ? <span class="sub">changed by another page, or by the server</span> : null}
        </span>
      </li>
    );
  }
  const hint = callHint(event);
  return (
    <li class="step">
      <span class="kind">{callKind(event, props.traffic)}</span>
      <span class="what">
        <span class="mono">{callText(event)}</span>
        {event.updates.length === 0 ? null : <span class="sub">{`changed ${event.updates.join(', ')}`}</span>}
        {hint === null ? null : <span class="hint">{hint}</span>}
      </span>
    </li>
  );
}
