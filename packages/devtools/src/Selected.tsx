/** The part of the page that is selected: what is wanted there, and what an author would want to know of it. */
import type { Changer, ServerRead } from './changers';
import { htmlOf, looksOf, notesWithin, type Part } from './inspect';
import { lastValueOf, type ServerEvent } from './server';
import { kindWord } from './sites';
import { At, Value } from './Value';
import { inFull, inShort } from './values';

/** Read again when the page updated (`updates`). */
const notesOf = (element: Element, _updates: number) => notesWithin(element);
const htmlNow = (element: Element, _updates: number) => htmlOf(element);
/** `size` too: a part looks different once the window is narrower. */
const looksNow = (element: Element, _updates: number, _size: string) => looksOf(element);

/** `size`, and not the box: a scroll moves the box at every frame, and changes nothing that is shown here. */
export function Selected(props: {
  element: Element; updates: number; part: Part | null; size: string; note: string;
  changers: readonly Changer[]; serverReads: readonly ServerRead[]; traffic: readonly ServerEvent[]; observing: boolean;
  onNote: (note: string) => void; onAround: () => void; onInside: () => void; onOpen: (place: string) => void;
  onAct: (changer: Changer) => void; onPoint: (element: Element | null) => void; onObserve: () => void;
}) {
  const part = props.part;
  const around = part?.around ?? [];
  const { reads, listens } = notesOf(props.element, props.updates);
  const write = (event: InputEvent) => props.onNote((event.currentTarget as HTMLTextAreaElement).value);

  return (
    <div class="body">
      <div class="heading">
        <div class="title">
          {around.length === 0 ? null : (
            <div class="crumbs">
              {around.map((component) => (
                <span><button class="at" type="button" title={`Open ${component.place}`} onClick={() => props.onOpen(component.place)}>{component.name}</button>{' › '}</span>
              ))}
            </div>
          )}
          <h1>{part?.name ?? 'Not part of a component'}</h1>
          {part === null ? null : <At place={part.place} onOpen={props.onOpen} />}
        </div>
        <div class="steps">
          <button class="small" type="button" title="The element around it (Alt ↑)" onClick={props.onAround}>↑ Around</button>
          <button class="small" type="button" title="Back to the element inside (Alt ↓)" onClick={props.onInside}>↓ Inside</button>
        </div>
      </div>

      <textarea class="ask" rows={2} aria-label="What should change here" value={props.note} onInput={write}
        placeholder="What should change here? It goes on top of the report."></textarea>

      {reads.length === 0 ? null : (
        <section>
          <h2>What it shows</h2>
          <div class="card">
            {reads.map((read) => (
              <div class="read">
                <div class="name-line">
                  {read.kind === '' ? null : <span class="kind">{kindWord(read.kind)}</span>}
                  <span class="mono name">{read.name}</span>
                  {read.from.length === 0 ? null : <span class="mono from">{`← ${read.from.join(', ')}`}</span>}
                </div>
                {read.targets.map((target) => (
                  <div class="target" title={target.code}>
                    <span>{target.where}</span>
                    <span class="mono now">{target.now}</span>
                    {target.place === '' ? null : <At place={target.place} onOpen={props.onOpen} />}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {part === null || part.holds.length === 0 ? null : (
        <section>
          <h2>{`What ${part.name} holds`}</h2>
          <div class="card">
            {part.holds.map((row) => (
              <div class="held">
                <div class="name-line">
                  <span class="kind">{kindWord(row.kind)}</span>
                  <span class="mono name">{row.name}</span>
                  {row.from.length === 0 ? null : <span class="mono from">{`← ${row.from.join(', ')}`}</span>}
                </div>
                <Value short={row.short} full={row.full} />
              </div>
            ))}
          </div>
        </section>
      )}

      {part === null || part.props.length === 0 ? null : (
        <section>
          <h2>Props</h2>
          <div class="card">
            {part.props.map((row) => (
              <div class="held">
                <div class="name-line"><span class="mono name">{row.name}</span></div>
                <Value short={row.short} full={row.full} />
              </div>
            ))}
          </div>
        </section>
      )}

      {props.serverReads.length === 0 ? null : (
        <section>
          <h2>From the server</h2>
          <div class="card">
            {props.serverReads.map((read) => <FromServer read={read} traffic={props.traffic} />)}
          </div>
        </section>
      )}

      {props.changers.length === 0 && reads.length === 0 ? null : (
        <section>
          <h2>What can change it</h2>
          <div class="card">
            {props.changers.length === 0 ? (
              <div class="empty">No control on this page. Press Observe to see what does.</div>
            ) : props.changers.map((changer) => (
              <div class="changer" onPointerEnter={() => props.onPoint(changer.element)} onPointerLeave={() => props.onPoint(null)}>
                <div class="what">
                  <div>{`${changer.event} on ${changer.label}`}</div>
                  <div class="sub">
                    {`changes ${changer.changes.join(', ')}${changer.others === 0 ? '' : `; ${changer.others} more like it on the page`}`}
                  </div>
                  {changer.place === '' ? null : <At place={changer.place} onOpen={props.onOpen} />}
                </div>
                {changer.doable ? <button class="small do" type="button" onClick={() => props.onAct(changer)}>Do it</button> : null}
              </div>
            ))}
          </div>
          {props.observing ? null : <button class="small observe-now" type="button" onClick={props.onObserve}>Observe what changes it</button>}
        </section>
      )}

      {listens.length === 0 ? null : (
        <section>
          <h2>What it listens to</h2>
          <div class="card">
            {listens.map((listen) => (
              <div class="read">
                <div>{`${listen.events.join(', ')} on ${listen.on}`}</div>
                {listen.place === '' ? null : <At place={listen.place} onOpen={props.onOpen} />}
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>Element</h2>
        <div class="card">
          <div class="read mono html">{htmlNow(props.element, props.updates)}</div>
          {looksNow(props.element, props.updates, props.size).map((look) => (
            <div class="kv"><span>{look.name}</span><span class="mono">{look.value}</span></div>
          ))}
        </div>
      </section>
    </div>
  );
}

function FromServer(props: { read: ServerRead; traffic: readonly ServerEvent[] }) {
  const value = lastValueOf(props.read.name, props.traffic);
  return (
    <div class="held">
      <div class="name-line">
        <span class="kind">{props.read.live.length === 0 ? 'call' : 'live'}</span>
        <span class="mono name">{props.read.name}</span>
        {props.read.live.length === 0 ? null : <span class="from">{`updates with ${props.read.live.join(', ')}`}</span>}
      </div>
      {value === undefined ? <span class="sub">It came with the page.</span> : <Value short={inShort(value)} full={inFull(value)} />}
    </div>
  );
}
