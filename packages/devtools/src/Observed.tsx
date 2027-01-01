/** What was observed, newest first: each reaction from what was done to what the page shows differently. */
import type { Changed, Reaction } from './observe';
import type { ChangeGroup } from './reading';
import type { ServerEvent } from './server';
import { kindWord } from './sites';
import { ServerStep } from './Traffic';
import { At } from './Value';
import { differenceText } from './values';

export function Observed(props: {
  reactions: readonly Reaction[]; observing: boolean; traffic: readonly ServerEvent[]; problems: readonly string[]; reviewing: number | null;
  onClear: () => void; onReview: (id: number | null) => void; onStep: (by: number) => void; onOpen: (place: string) => void;
  onCopy: (reaction: Reaction) => void; onObserve: () => void;
}) {
  let body = undefined as HTMLDivElement | undefined;
  // A new reaction comes at the top: keep it in view.
  $effect(() => {
    if (body !== undefined && props.reactions.length > 0) body.scrollTop = 0;
  });
  // The one being looked at is kept in view as ← → step through the list.
  $effect(() => {
    if (body !== undefined && props.reviewing !== null) body.querySelector('.turn.reviewed')?.scrollIntoView({ block: 'nearest' });
  });
  const told = props.reactions.flatMap((reaction) => reaction.problems);
  const others = props.problems.filter((problem) => !told.includes(problem));

  return (
    <div class="body" ref={body}>
      {others.length === 0 ? null : (
        <section class="problems">
          <h2>Errors on the page</h2>
          {others.map((problem) => <pre class="problem mono">{problem}</pre>)}
        </section>
      )}
      {props.reactions.length === 0 ? (
        <div class="empty">
          {props.observing ? 'Use the page. Each thing you do is listed here with all that follows from it.'
            : 'See what follows from a click: what the server answered, which state changed, and what the page shows.'}
          {props.observing ? null : <button class="small observe-now" type="button" onClick={props.onObserve}>Observe</button>}
        </div>
      ) : (
        <div class="list-head">
          <span class="sub">{props.reactions.length === 1 ? '1 reaction' : `${props.reactions.length} reactions, newest first`}</span>
          <span class="head-actions">
            <button class="small" type="button" aria-label="The one before (←)" onClick={() => props.onStep(-1)}>←</button>
            <button class="small" type="button" aria-label="The one after (→)" onClick={() => props.onStep(1)}>→</button>
            <button class="small clear" type="button" onClick={props.onClear}>Clear</button>
          </span>
        </div>
      )}
      {props.reactions.map((reaction) => (
        <ReactionCard reaction={reaction} number={reaction.id} reviewed={reaction.id === props.reviewing} traffic={props.traffic}
          onReview={props.onReview} onOpen={props.onOpen} onCopy={props.onCopy} />
      ))}
    </div>
  );
}

/** How many changes of the page are listed before "more" is asked for. */
const FIRST_CHANGES = 5;

function ReactionCard(props: {
  reaction: Reaction; number: number; reviewed: boolean; traffic: readonly ServerEvent[];
  onReview: (id: number | null) => void; onOpen: (place: string) => void; onCopy: (reaction: Reaction) => void;
}) {
  const reaction = props.reaction;
  let whole = false;
  const unfold = () => { whole = !whole; };
  const groups = whole ? reaction.groups : reaction.groups.slice(0, FIRST_CHANGES);
  const hidden = reaction.groups.length - groups.length;
  const hasMore = reaction.groups.length > FIRST_CHANGES || reaction.passed.length > 0 || reaction.reran.length > 0;

  return (
    <section class={props.reviewed ? 'turn reviewed' : 'turn'}>
      <div class="turn-head">
        <span class="number mono">{String(props.number)}</span>
        <button class="trigger" type="button" title="Show on the page what it changed" onClick={() => props.onReview(reaction.id)}>{reaction.trigger}</button>
        {reaction.ms === null ? null : <span class="mono sub ms">{`${reaction.ms} ms`}</span>}
      </div>
      {reaction.detail === null ? null : <div class="sub detail">{reaction.detail}</div>}
      {reaction.place === '' ? null : <At place={reaction.place} onOpen={props.onOpen} />}
      <ol class="timeline">
        {reaction.problems.map((problem) => (
          <li class="step broken"><span class="kind">error</span><span class="what"><pre class="problem mono">{problem}</pre></span></li>
        ))}
        {reaction.address === null ? null : (
          <li class="step"><span class="kind">went</span><span class="what mono">{`${reaction.address.from} → ${reaction.address.to}`}</span></li>
        )}
        {reaction.server.map((call) => <ServerStep event={call} traffic={[...reaction.live, ...props.traffic]} lead={false} />)}
        {reaction.live.map((update) => <ServerStep event={update} traffic={props.traffic} lead={false} />)}
        {reaction.changed.map((entry) => <ChangedStep entry={entry} onOpen={props.onOpen} />)}
        {reaction.groups.length === 0 ? (
          <li class="step"><span class="kind">page</span><span class="what">nothing it shows changed</span></li>
        ) : groups.map((group) => <PageStep group={group} onOpen={props.onOpen} />)}
      </ol>
      {whole && reaction.reran.length > 0 ? <div class="sub">{`Ran again: ${reaction.reran.join(', ')}`}</div> : null}
      {whole && reaction.passed.length > 0 ? <div class="sub">{`Props handed on: ${reaction.passed.join(', ')}`}</div> : null}
      <div class="turn-foot">
        {hasMore ? <button class="link" type="button" onClick={unfold}>{whole ? 'Less' : hidden > 0 ? `${hidden} more changes, and what ran` : 'What ran'}</button> : null}
        <button class="link" type="button" onClick={() => props.onCopy(reaction)}>Copy this one</button>
      </div>
    </section>
  );
}

function ChangedStep(props: { entry: Changed; onOpen: (place: string) => void }) {
  const entry = props.entry;
  const lines = entry.differences.length === 0 ? [`${entry.name} was written, and reads the same`] : entry.differences.map((difference) => differenceText(entry.name, difference));
  return (
    <li class="step">
      <span class="kind">{kindWord(entry.kind)}</span>
      <span class="what">
        {lines.map((line) => <span class="mono difference">{line}</span>)}
        <span class="sub">
          {entry.times === 1 ? `${entry.component} ` : `${entry.component}, in ${entry.times} of them `}
          <At place={entry.place} onOpen={props.onOpen} />
        </span>
      </span>
    </li>
  );
}

function PageStep(props: { group: ChangeGroup; onOpen: (place: string) => void }) {
  const group = props.group;
  const isChange = group.kind === 'changed';
  const title = isChange ? group.what : `${group.what} ${group.kind}`;
  return (
    <li class="step">
      <span class="kind">page</span>
      <span class="what">
        <span>{isChange && group.times > 1 ? `${title}, ${group.times} times` : title}</span>
        {group.examples.map((example) => <span class="mono difference">{example}</span>)}
        <span class="sub">
          {`${group.component}${isChange && group.reads !== '' ? ` shows ${group.reads}` : ''} `}
          {group.place === '' ? null : <At place={group.place} onOpen={props.onOpen} />}
        </span>
      </span>
    </li>
  );
}
