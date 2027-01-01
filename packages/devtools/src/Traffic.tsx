/** What the page and the server said to each other, newest first, with what was asked and what was answered. */
import { callHint, callIsBroken, callKind, callOutcome, callText, exchanges, liveText, type ServerEvent } from './server';
import { Value } from './Value';
import { inFull, inShort } from './values';

/**
 * One exchange per action, each a short timeline: an update, then the live reads it refreshed; a live read loading, or
 * refreshed from another page or the server itself; a plain call.
 */
export function Traffic(props: { traffic: readonly ServerEvent[]; onClear: () => void }) {
  const list = exchanges(props.traffic);
  let body = undefined as HTMLDivElement | undefined;
  // A new one comes at the top: keep it in view.
  $effect(() => {
    if (body !== undefined && list.length > 0) body.scrollTop = 0;
  });
  return (
    <div class="body" ref={body}>
      {list.length === 0 ? (
        <div class="empty">Nothing asked yet. Each call to a server function shows here with what was sent and what came back.</div>
      ) : (
        <div class="list-head">
          <span class="sub">{list.length === 1 ? '1 exchange' : `${list.length} exchanges, newest first`}</span>
          <button class="small clear" type="button" onClick={props.onClear}>Clear</button>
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

/** A call with its answer, or a live read that loaded or got a new value. */
export function ServerStep(props: { event: ServerEvent; traffic: readonly ServerEvent[]; lead: boolean }) {
  const event = props.event;
  if (event.type === 'live') {
    return (
      <li class="step">
        <span class="kind">live</span>
        <span class="what">
          <span>{liveText(event)}</span>
          {props.lead && !event.first ? <span class="sub">changed by another page, or by the server</span> : null}
          {event.value === undefined ? null : <Value short={inShort(event.value)} full={inFull(event.value)} label="what it got" />}
        </span>
      </li>
    );
  }
  const hint = callHint(event);
  return (
    <li class={callIsBroken(event) ? 'step broken' : 'step'}>
      <span class="kind">{callKind(event, props.traffic)}</span>
      <span class="what">
        <span class="mono call">{callText(event)}</span>
        <span class="sub outcome">{event.updates.length === 0 ? callOutcome(event) : `${callOutcome(event)} · updates ${event.updates.join(', ')}`}</span>
        {event.answer === undefined ? null : <Value short={inShort(event.answer)} full={inFull(event.answer)} label="the answer" />}
        {hint === null ? null : <span class="hint">{hint}</span>}
      </span>
    </li>
  );
}
