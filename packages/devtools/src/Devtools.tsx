/**
 * The devtools, as an Auwla application of their own (`wiki/devtools.md`): one card in a corner of the page.
 *
 * `Alt A` turns them on. Then there are two things to do: select a part of the page (`V`), or observe what follows from
 * using it (`O`). Both go into one report, which `C` copies for a coding agent.
 *
 * Only the `.tsx` files are compiled by Auwla. The modules they import are plain JavaScript, and give them records that
 * never change, marked as such (`markHandle`): nothing here is ever searched for changes. Looking at the page never runs
 * its code.
 */
import { act, selectionFor, type Changer } from './changers';
import { inCorner, otherSide, rememberCorner, rememberedCorner } from './corner';
import { partAt, type Part } from './inspect';
import { Observed } from './Observed';
import { observe, type Reaction } from './observe';
import { followPage, type Fact } from './page';
import { lastPlace } from './places';
import { isTelling, values, type Change } from './reading';
import { origin, report, type Pick, type ReportInput } from './report';
import { Selected } from './Selected';
import { withEvents, type ServerEvent } from './server';
import { settings } from './settings';
import { named } from './sites';
import { Traffic } from './Traffic';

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

function place(box: Box | null): string {
  return box === null ? 'display: none'
    : `display: block; left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px`;
}

/** A tag under a changed part, saying what changed there. */
function label(box: Box | null): string {
  return box === null ? 'display: none' : `display: block; left: ${Math.max(0, box.left)}px; top: ${box.top + box.height + 4}px`;
}

/** A number at the top left of a part that is in the report. */
function pin(box: Box | null): string {
  return box === null ? 'display: none' : `display: flex; left: ${Math.max(0, box.left - 10)}px; top: ${Math.max(0, box.top - 10)}px`;
}

function size(box: Box): string {
  return `${Math.round(box.width)} × ${Math.round(box.height)}`;
}

/** What the line above the buttons says, for a moment. */
interface Message {
  readonly text: string;
  readonly link: string | null;
}

/** What the page must not hear while parts are picked, besides the click. */
const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup'] as const;

const MESSAGE_MS = 6000;
const LIT_MS = 1500;
const MOST_REACTIONS = 100;
const MOST_PROBLEMS = 20;

const PICK_FIRST = 'Select a part or observe the page first: that is what the report holds.';

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What the report holds now: `2 parts and 3 reactions`. */
function contents({ picks, reactions, traffic, problems }: ReportInput): string {
  const parts = [
    picks.length === 0 ? '' : counted(picks.length, 'part', 'parts'),
    reactions.length === 0 ? '' : counted(reactions.length, 'reaction', 'reactions'),
    picks.length === 0 && reactions.length === 0 && traffic.length > 0 ? 'what the server answered' : '',
    problems.length === 0 ? '' : counted(problems.length, 'error', 'errors'),
  ].filter((part) => part !== '');
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** Puts `text` on the clipboard. A page on another computer's address may not use the new way. */
async function toClipboard(text: string): Promise<boolean> {
  const document = settings.document;
  try {
    await document.defaultView!.navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    settings.host.shadowRoot!.append(field);
    field.select();
    const isCopied = document.execCommand?.('copy') === true;
    field.remove();
    return isCopied;
  }
}

/** Asks the dev server to open `src/App.auwla:12` in the editor. */
async function openInEditor(at: string): Promise<Message> {
  const line = /:(\d+)$/.exec(at);
  const query = new URLSearchParams({ file: `./${line === null ? at : at.slice(0, line.index)}` });
  if (line !== null) query.set('line', line[1]!);

  const response = await settings.document.defaultView!.fetch(`/__aw/open-in-editor?${query}`, { method: 'POST' }).catch(() => null);
  const result = response === null ? null : await response.json().catch(() => null);
  return {
    text: typeof result?.message === 'string' ? result.message : 'This dev server could not reach the editor.',
    link: typeof result?.vscode === 'string' && result.vscode.startsWith('vscode://file/') ? result.vscode : null,
  };
}

export function Devtools() {
  let on = false;
  // Each click on the page picks a part, until this is turned off. Then the page has its clicks.
  let picking = false;
  // Written by the page-wide listeners below: typed wide, as TypeScript sees no write here.
  let hovered = null as Element | null;
  // What the pointer is on in the card, shown on the page.
  let pointed = null as Element | null;
  // The parts in the report, and the one being looked at. One that has no note leaves when another is picked.
  let picks = [] as readonly Pick[];
  let selected = null as number | null;
  let lastPick = 0;
  // The elements that "Around" came from, for "Inside".
  let inner = [] as readonly Element[];
  // Moves after each update of the page: what its notes say is read again.
  let updates = 0;
  // Moves then too, and on scroll and on resize: every box is measured again.
  let frame = 0;
  // While it runs, clicks go to the page, and each reaction is listed.
  let observing = false;
  let reactions = [] as readonly Reaction[];
  let reviewing = null as number | null;
  // What the last reaction changed, lit up on the page for a moment.
  let lit = [] as readonly Element[];
  // "Do it": the control to use once the observer listens.
  let action = null as Changer | null;
  // What the page and the server said to each other, newest first (`server.ts`).
  let traffic = [] as readonly ServerEvent[];
  let problems = [] as readonly string[];
  // The card: open or only its bar, its corner, and where it is while it is dragged.
  let panel = false;
  let tab = 'selected' as 'selected' | 'observed' | 'server';
  let corner = rememberedCorner();
  let dragging = null as { left: number; top: number; offsetX: number; offsetY: number; width: number; height: number } | null;
  let message = null as Message | null;

  const say = (text: string, link: string | null = null) => { message = { text, link }; };
  const stop = () => { observing = false; };
  const stopPicking = () => {
    picking = false;
    hovered = null;
  };
  /** Choose a part of the page. Observing stops: its clicks are the page's. */
  const pick = () => {
    stop();
    message = null;
    reviewing = null;
    picking = true;
  };
  const togglePicking = () => {
    if (picking) stopPicking();
    else pick();
  };
  const startObserving = () => {
    stopPicking();
    message = null;
    tab = 'observed';
    panel = true;
    observing = true;
  };
  const toggleObserving = () => {
    if (observing) stop();
    else startObserving();
  };
  /** Keeps the parts that somebody wrote a note to. */
  const withNotes = () => picks.filter((entry) => entry.note.trim() !== '');
  const deselect = () => {
    picks = withNotes();
    selected = null;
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
    deselect();
    on = false;
    panel = false;
    message = null;
  };
  const togglePanel = () => { panel = !panel; };

  const select = (element: Element) => {
    const known = picks.find((entry) => entry.element === element);
    const entry = known ?? { id: ++lastPick, element, note: '', ...origin(element) };
    picks = known === undefined ? [...withNotes(), entry] : picks;
    selected = entry.id;
    inner = [];
    tab = 'selected';
    panel = true;
    // The card goes to the other side when it would lie over the part.
    corner = otherSide(corner, element.getBoundingClientRect(), settings.document.defaultView!.innerWidth);
  };
  const look = (id: number) => {
    selected = id;
    inner = [];
    tab = 'selected';
  };
  const drop = (id: number) => {
    picks = picks.filter((entry) => entry.id !== id);
    if (selected === id) selected = picks.at(-1)?.id ?? null;
  };
  const note = (text: string) => {
    picks = picks.map((entry) => entry.id === selected ? { ...entry, note: text } : entry);
  };
  const reselect = (element: Element) => {
    picks = picks.map((entry) => entry.id === selected ? { ...entry, element, ...origin(element) } : entry);
  };
  const goAround = () => {
    const element = picks.find((entry) => entry.id === selected)?.element;
    const outer = element?.parentElement ?? null;
    if (element === undefined || outer === null || outer === settings.document.body) return;
    inner = [...inner, element];
    reselect(outer);
  };
  const goInside = () => {
    const element = picks.find((entry) => entry.id === selected)?.element;
    const next = inner.at(-1) ?? element?.firstElementChild ?? null;
    if (next === null) return;
    inner = inner.slice(0, -1);
    reselect(next);
  };

  const clearReactions = () => {
    reactions = [];
    lit = [];
    reviewing = null;
    problems = [];
  };
  /** Look at a reaction: its changes are shown on the page. Again, or `null`, stops looking. */
  const review = (id: number | null) => { reviewing = id === reviewing ? null : id; };
  /** Step to the reaction before (`-1`) or after (`1`) the one looked at, in the order they happened. */
  const step = (by: number) => {
    if (reactions.length === 0) return;
    const order = [...reactions].reverse();
    const at = order.findIndex((reaction) => reaction.id === reviewing);
    const next = at === -1 ? (by < 0 ? order.length - 1 : 0) : Math.min(order.length - 1, Math.max(0, at + by));
    reviewing = order[next]!.id;
  };

  const copyOnly = async (input: ReportInput) => {
    const held = contents(input);
    if (held === '') {
      say(PICK_FIRST);
      return;
    }
    say(await toClipboard(report(input)) ? `Copied ${held}. Paste it to your agent.` : 'The browser did not allow copying here.');
  };
  const copyReport = () => copyOnly({ picks, reactions, traffic, problems });
  const copyReaction = (reaction: Reaction) => copyOnly({ picks: [], reactions: [reaction], traffic: [], problems: [] });
  const open = async (at: string) => {
    const answer = await openInEditor(at);
    say(answer.text, answer.link);
  };

  /** Hold the card by its bar or its tabs, where the pointer is on it. It goes to the nearest corner when it is let go. */
  const grab = (event: PointerEvent) => {
    if ((event.target as Element).closest('button, a') !== null) return;
    const box = (event.currentTarget as Element).closest('.dock')!.getBoundingClientRect();
    event.preventDefault();
    dragging = { left: box.left, top: box.top, offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, width: box.width, height: box.height };
  };

  /** Each reaction, newest first; what it changed is lit up. */
  const observed = (reaction: Reaction) => {
    reactions = [reaction, ...reactions].slice(0, MOST_REACTIONS);
    lit = reaction.changes.flatMap((change) => change.kind === 'removed' || change.element === null ? [] : [change.element]);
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
    // Picking is not using the page: the app does not see these clicks, until picking is turned off.
    event.preventDefault();
    event.stopPropagation();
    // From the note of the part before: the keys are commands again.
    (settings.host.shadowRoot!.activeElement as HTMLElement | null)?.blur();
    select(target);
  };
  /** A list that opens, or something that is dragged, acts before the click. */
  const onPress = (event: Event) => {
    if (!picking || pageTarget(event) === null) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey && event.code === 'KeyA') {
      event.preventDefault();
      if (on) turnOff();
      else turnOn();
      return;
    }
    if (!on) return;
    if (event.altKey && selected !== null && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      if (event.key === 'ArrowUp') goAround();
      else goInside();
      return;
    }
    // Where it really happened: outside, an event in the card is the host's.
    const target = event.composedPath()[0] as Element | undefined;
    const typing = (target?.closest?.('input, textarea, select, [contenteditable]') ?? null) !== null;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (typing) (target as HTMLElement).blur();
      else if (reviewing !== null) reviewing = null;
      else if (observing) stop();
      else if (picking && (selected !== null || reactions.length > 0)) stopPicking();
      else if (selected !== null) deselect();
      else turnOff();
      return;
    }
    if (typing || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === 'arrowleft' || key === 'arrowright') {
      if (!panel || tab !== 'observed' || reactions.length === 0) return;
      step(key === 'arrowleft' ? -1 : 1);
    } else if (key === 'o' || key === 'r') toggleObserving();
    else if (key === 'v') togglePicking();
    else if (key === 'p') togglePanel();
    else if (key === 'c') void copyReport();
    else return;
    event.preventDefault();
  };
  const onMove = () => {
    if (on) frame++;
  };
  const onFacts = (facts: readonly Fact[]) => {
    const events = facts.flatMap((fact) => fact.kind === 'server' ? [fact.event] : []);
    if (events.length > 0) traffic = withEvents(traffic, events);
    const errors = facts.flatMap((fact) => fact.kind === 'problem' ? [fact.text] : []);
    if (errors.length > 0) problems = [...new Set([...problems, ...errors])].slice(-MOST_PROBLEMS);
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
    for (const press of PRESSES) document.addEventListener(press, onPress, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    view.addEventListener('scroll', onMove, true);
    view.addEventListener('resize', onMove);
    return () => {
      stopFollowing();
      document.removeEventListener('pointermove', onPointerMove, true);
      for (const press of PRESSES) document.removeEventListener(press, onPress, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      view.removeEventListener('scroll', onMove, true);
      view.removeEventListener('resize', onMove);
    };
  });

  $effect(() => {
    if (!observing) return;
    return observe(observed);
  });

  // "Do it": the control is used once the observer above listens, so that its reaction is told.
  $effect(() => {
    if (!observing || action === null) return;
    const chosenAction = action;
    action = null;
    act(chosenAction);
  });

  $effect(() => {
    if (lit.length === 0) return;
    const timer = setTimeout(() => { lit = []; }, LIT_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (message === null) return;
    const timer = setTimeout(() => { message = null; }, MESSAGE_MS);
    return () => clearTimeout(timer);
  });

  // While the card is held, it follows the pointer until it is let go.
  $effect(() => {
    if (dragging === null) return;
    const view = settings.document.defaultView!;
    const held = dragging;
    const move = (event: PointerEvent) => {
      dragging = { ...held, left: event.clientX - held.offsetX, top: event.clientY - held.offsetY };
    };
    const release = () => {
      if (dragging !== null) corner = rememberCorner(dragging, { width: view.innerWidth, height: view.innerHeight });
      dragging = null;
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', release);
    return () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', release);
    };
  });

  const current = picks.find((entry) => entry.id === selected) ?? null;
  // A part the page removed is no longer there to show.
  const target = on ? present(hovered, updates) : null;
  const chosen = on && current !== null ? present(current.element, updates) : null;
  const hoverBox = measure(target, frame);
  const hoveredPart = partOf(target, updates);
  const selectedPart = partOf(chosen, updates);
  const selectedBox = measure(chosen, frame);
  // What can change the selected part, read again as the page changes.
  const { changers, serverReads } = selectionOf(chosen, updates, traffic);
  // The reaction being looked at, and its changes still on the page.
  const reviewed = reactions.find((reaction) => reaction.id === reviewing) ?? null;
  const shown = reviewed === null ? [] : spots(reviewed.changes, frame);
  const held = contents({ picks, reactions, traffic, problems });
  const doIt = (changer: Changer) => {
    action = changer;
    stopPicking();
    observing = true;
  };
  const point = (element: Element | null) => { pointed = element; };

  return (
    <div class="root">
      {on ? null : (
        <button class={`launcher ${inCorner(corner)}`} type="button" title="Auwla devtools (Alt A)" onClick={turnOn}>
          <Leaf /> Devtools <span class="key">Alt A</span>
        </button>
      )}
      {on ? (
        <div class="layer" aria-hidden="true">
          <div class="box parent" style={place(around(hoveredPart, frame))}></div>
          <div class="box hover" style={place(hoverBox)}></div>
          <div class="box selected" style={place(selectedBox)}></div>
          <div class="box pointed" style={place(measure(present(pointed, frame), frame))}></div>
          {lit.map((element) => <div class="box lit" style={place(measure(present(element, frame), frame))}></div>)}
          {shown.map((spot) => <div class={spot.gone ? 'box review gone' : 'box review'} style={place(spot.box)}></div>)}
          {shown.map((spot) => <div class="review-tag" style={label(spot.box)}>{spot.tags.join('\n')}</div>)}
          {picks.length < 2 ? null : picks.map((entry, index) => (
            <div class="mark" style={pin(measure(present(entry.element, frame), frame))}>{String(index + 1)}</div>
          ))}
          {target !== null && hoverBox !== null ? (
            <div class="tag" style={`display: flex; left: ${Math.max(0, hoverBox.left)}px; top: ${Math.max(0, hoverBox.top - 24)}px`}>
              {hoveredPart === null ? '' : `${hoveredPart.name} `}
              <span class="dim">{`${target.localName} · ${size(hoverBox)}`}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {on ? (
        <div class={dragging === null ? `dock ${inCorner(corner)}` : 'dock held'} style={dragging === null ? '' : `left: ${dragging.left}px; top: ${dragging.top}px`}>
          {panel ? (
            <aside class="panel" aria-label="Devtools panel">
              <nav aria-label="Panels" onPointerDown={grab}>
                <button class="tab" type="button" aria-current={tab === 'selected' ? 'page' : 'false'} onClick={() => { tab = 'selected'; }}>Selected</button>
                <button class="tab" type="button" aria-current={tab === 'observed' ? 'page' : 'false'} onClick={() => { tab = 'observed'; }}>
                  {reactions.length === 0 ? 'Observed' : `Observed ${reactions.length}`}
                </button>
                <button class="tab" type="button" aria-current={tab === 'server' ? 'page' : 'false'} onClick={() => { tab = 'server'; }}>Server</button>
                {problems.length === 0 ? null : (
                  <button class="tab errors" type="button" onClick={() => { tab = 'observed'; }}>{counted(problems.length, 'error', 'errors')}</button>
                )}
              </nav>
              {tab === 'selected' && picks.length > 1 ? (
                <div class="picks">
                  {picks.map((entry, index) => (
                    <span class={entry.id === selected ? 'chip here' : 'chip'}>
                      <button type="button" onClick={() => look(entry.id)}><span class="number">{String(index + 1)}</span> {named(entry.element)}</button>
                      <button type="button" aria-label="Take it out of the report" onClick={() => drop(entry.id)}>×</button>
                    </span>
                  ))}
                </div>
              ) : null}
              {tab === 'server' ? <Traffic traffic={traffic} onClear={() => { traffic = []; }} />
                : tab === 'observed' ? (
                  <Observed reactions={reactions} observing={observing} traffic={traffic} problems={problems} reviewing={reviewing}
                    onClear={clearReactions} onReview={review} onStep={step} onOpen={open} onCopy={copyReaction} onObserve={startObserving} />
                ) : current !== null && chosen !== null && selectedBox !== null ? (
                  <Selected element={chosen} updates={updates} part={selectedPart} size={size(selectedBox)} note={current.note} changers={changers}
                    serverReads={serverReads} traffic={traffic} observing={observing} onNote={note} onAround={goAround} onInside={goInside}
                    onOpen={open} onAct={doIt} onPoint={point} onObserve={startObserving} />
                ) : (
                  <div class="body">
                    <div class="empty">{current !== null ? 'The part you selected is no longer on the page.'
                      : picking ? 'Click the part of the page you mean.' : 'Press Select (V), then click the part of the page you mean.'}</div>
                  </div>
                )}
              <footer>
                <span class="sub">{held === '' ? 'The report is empty.' : `In the report: ${held}`}</span>
                <button class="copy" type="button" onClick={copyReport}>Copy for your agent <span class="key">C</span></button>
              </footer>
            </aside>
          ) : null}
          <div class="bar" onPointerDown={grab}>
            <div class="tip" role="status">
              {message !== null ? (
                <span>{message.text}{message.link === null ? null : <a href={message.link}>Open in VS Code</a>}</span>
              ) : observing ? (
                <span><span class="dot"></span>Observing: use the page as you always do.</span>
              ) : picking ? (
                <span>{chosen === null ? 'Click the part of the page you mean.' : 'Click another part, or press V to use the page.'}</span>
              ) : chosen !== null ? (
                <span>The page has its clicks. Press V to select again.</span>
              ) : (
                <span>Select a part, or observe what the page does.</span>
              )}
            </div>
            <div class="toolbar" role="toolbar" aria-label="Auwla devtools">
              <button class="mode" type="button" aria-pressed={picking ? 'true' : 'false'} onClick={togglePicking}>Select <span class="key">V</span></button>
              <button class={observing ? 'mode observing' : 'mode'} type="button" aria-pressed={observing ? 'true' : 'false'} onClick={toggleObserving}>
                {observing ? 'Stop' : 'Observe'} <span class="key">O</span>
              </button>
              <span class="space"></span>
              <button class="mode" type="button" aria-pressed={panel ? 'true' : 'false'} onClick={togglePanel}>{panel ? 'Hide' : 'Show'} <span class="key">P</span></button>
              <button class="mode" type="button" aria-label="Turn off (Alt A)" title="Turn off (Alt A)" onClick={turnOff}>×</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Auwla's leaf. */
function Leaf() {
  return <svg class="leaf" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3C10 3 3 9 3 17v4h3c0-7 4-11 10-13-4 3-7 7-7 12 8 1 12-6 12-17z" /></svg>;
}

/** Where the changes of the reaction being looked at are shown on the page, and what each tag says. */
interface Spot {
  readonly box: Box;
  /** The part is off the page: the box is where it was (dashed). */
  readonly gone: boolean;
  readonly tags: string[];
}

/** Another page changes everywhere at once: tags over each other say nothing. */
const MOST_SPOTS = 24;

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
    // Such as the menu of a narrow window.
    const isHidden = here !== null && here.checkVisibility?.() === false;
    if (isHidden || !isTelling(change)) continue;
    const was = here !== null || change.element === null ? null : lastPlace(change.element);
    const box = here !== null ? measure(here, frame)
      : was === null ? null
      : { left: was.left - view.scrollX, top: was.top - view.scrollY, width: was.width, height: was.height };
    if (box === null) continue;
    const gone = here === null;
    const text = !gone || change.kind === 'removed' ? said(change) : `${said(change)}, gone now`;
    const key = change.element ?? change;
    const spot = byPart.get(key);
    if (spot !== undefined) spot.tags.push(text);
    else if (byPart.size < MOST_SPOTS) byPart.set(key, { box, gone, tags: [text] });
  }
  return [...byPart.values()];
}

/** How a change reads: `"coun 10" → "coun 11"`, or that a part was added or removed. */
function said(change: Change): string {
  const value = values(change);
  if (change.kind === 'added') return value === '' ? 'added' : `added ${value}`;
  if (change.kind === 'removed') return value === '' ? 'removed' : `removed (was ${value})`;
  return value;
}
