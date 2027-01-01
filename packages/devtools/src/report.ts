/**
 * The report: what was picked and what was observed, as Markdown for a coding agent or an issue (`wiki/devtools.md`).
 *
 * It answers what an agent would otherwise have to search or guess: what is wanted, the file and the line, what the page
 * shows there, what the component holds, and what followed from what. Values are the page's own, and bounded.
 */
import { selectionFor } from './changers';
import { htmlOf, looksOf, notesWithin, partAt } from './inspect';
import type { Changed, Reaction } from './observe';
import type { ChangeGroup } from './reading';
import { callHint, callKind, callOutcome, callText, exchanges, lastValueOf, liveText, type ServerCall, type ServerEvent } from './server';
import { settings } from './settings';
import { kindWord, named } from './sites';
import { differenceText, inReport, type Copy } from './values';

/** A part of the page that a person picked, and what they want there. */
export interface Pick {
  readonly id: number;
  readonly element: Element;
  readonly note: string;
  /** Where the page was, and the component that made the part, as it was picked: it may have left since. */
  readonly address: string;
  readonly made: { readonly name: string; readonly place: string } | null;
}

/** What is known of a part only while it is on the page. */
export function origin(element: Element): { readonly address: string; readonly made: Pick['made'] } {
  const { pathname, search } = settings.document.defaultView!.location;
  const part = partAt(element);
  return { address: pathname + search, made: part === null ? null : { name: part.name, place: part.place } };
}

export interface ReportInput {
  readonly picks: readonly Pick[];
  /** Newest first. */
  readonly reactions: readonly Reaction[];
  readonly traffic: readonly ServerEvent[];
  /** Errors since the page opened. */
  readonly problems: readonly string[];
}

const MOST_ROWS = 12;

export function report({ picks, reactions, traffic, problems }: ReportInput): string {
  const view = settings.document.defaultView!;
  const lines = [
    '# From the Auwla devtools',
    '',
    `Page: ${view.location.href} (window ${view.innerWidth} × ${view.innerHeight})`,
    'Files are named from the project\'s folder. Values are those of the running page.',
    '',
  ];

  picks.forEach((pick, index) => lines.push(...partLines(pick, picks.length === 1 ? '' : `${index + 1}. `, traffic), ''));

  if (reactions.length > 0) {
    lines.push('## What happened, oldest first', '');
    [...reactions].reverse().forEach((reaction, index) => lines.push(...reactionLines(reaction, index + 1), ''));
  } else {
    const calls = exchanges(traffic).slice(0, MOST_ROWS).reverse();
    // With a part picked, its own server reads are told there.
    if (calls.length > 0 && picks.length === 0) {
      lines.push('## The server, oldest first', '');
      for (const { lead, follow } of calls) {
        lines.push(...serverLines(lead));
        for (const update of follow) lines.push(`  - then live: ${liveText(update)}`);
      }
      lines.push('');
    }
  }

  const told = new Set(reactions.flatMap((reaction) => reaction.problems));
  const others = problems.filter((problem) => !told.has(problem));
  if (others.length > 0) lines.push('## Errors on the page', '', ...others.flatMap(fenced), '');

  return `${lines.join('\n').trimEnd()}\n`;
}

function fenced(text: string): string[] {
  return ['```', text, '```'];
}

/** A value after its name: on the same line when it is short, else below it. */
function valueLines(name: string, value: Copy, indent = ''): string[] {
  const text = inReport(value);
  if (!text.includes('\n')) return [`${indent}- ${name}: ${text}`];
  return [`${indent}- ${name}:`, ...['```', ...text.split('\n'), '```'].map((line) => `${indent}  ${line}`)];
}

function some<T>(rows: readonly T[], write: (row: T) => string[], indent = '  '): string[] {
  const lines = rows.slice(0, MOST_ROWS).flatMap(write);
  return rows.length > MOST_ROWS ? [...lines, `${indent}- … ${rows.length - MOST_ROWS} more`] : lines;
}

function partLines({ element, note, address, made }: Pick, number: string, traffic: readonly ServerEvent[]): string[] {
  const part = partAt(element);
  const lines = [`## ${number}${named(element)}${part === null ? '' : ` in ${part.name}`}`, ''];
  if (note.trim() !== '') lines.push(`**What I want:** ${note.trim()}`, '');
  if (!element.isConnected) {
    lines.push(`- It is no longer on the page. It was on \`${address}\`${made === null ? '' : `, in ${made.name} \`${made.place}\``}`);
    return [...lines, `- Element: \`${htmlOf(element)}\``];
  }

  const { reads, listens } = notesWithin(element);
  const { changers, serverReads } = selectionFor(element, traffic);
  if (part !== null) {
    const around = part.around.map(({ name, place }) => `${name} \`${place}\``).join(' › ');
    lines.push(`- Component: ${part.name}, \`${part.place}\`${around === '' ? '' : `, inside ${around}`}`);
  }
  lines.push(`- Element: \`${htmlOf(element)}\``);
  lines.push(`- Looks: ${looksOf(element).map(({ name, value }) => `${name} ${value}`).join('; ')}`);

  if (reads.length > 0) {
    lines.push('- Shows:', ...some(reads, (read) => {
      const source = read.from.length === 0 ? '' : ` ← ${read.from.join(', ')}`;
      const kind = read.kind === '' ? '' : ` (${kindWord(read.kind)}${source})`;
      return read.targets.slice(0, 3).map((target) => `  - ${target.where}: ${target.now} from \`${read.name}\`${kind}, \`${target.place}\``);
    }));
  }
  if (part !== null && part.holds.length > 0) {
    lines.push(`- ${part.name} holds:`, ...some(part.holds, (row) => {
      const source = row.from.length === 0 ? '' : ` ← ${row.from.join(', ')}`;
      return valueLines(`\`${row.name}\` (${kindWord(row.kind)}${source}, line ${row.line})`, row.value, '  ');
    }));
  }
  if (part !== null && part.props.length > 0) {
    lines.push('- Props:', ...some(part.props, (row) => valueLines(`\`${row.name}\``, row.value, '  ')));
  }
  if (listens.length > 0) {
    lines.push('- Listens:', ...some(listens, (listen) => [`  - ${listen.on}: ${listen.events.join(', ')}, \`${listen.place}\``]));
  }
  if (changers.length > 0) {
    lines.push('- Can be changed by:', ...some(changers, (changer) => [
      `  - ${changer.event} on ${changer.label}: changes ${changer.changes.join(', ')}, \`${changer.place}\`${changer.others === 0 ? '' : ` (${changer.others} more like it)`}`,
    ]));
  }
  if (serverReads.length > 0) {
    lines.push('- From the server:', ...some(serverReads, (read) => {
      const value = lastValueOf(read.name, traffic);
      const live = read.live.length === 0 ? '' : ` (live updates of ${read.live.join(', ')})`;
      return value === undefined ? [`  - \`${read.name}\`${live}`] : valueLines(`\`${read.name}\`${live}`, value, '  ');
    }));
  }
  return lines;
}

function reactionLines(reaction: Reaction, number: number): string[] {
  const lines = [`### ${number}. ${reaction.trigger}${reaction.ms === null ? '' : ` (${reaction.ms} ms)`}`, ''];
  if (reaction.detail !== null) lines.push(reaction.detail);
  if (reaction.place !== '') lines.push(`- Listener: \`${reaction.place}\``);
  if (reaction.address !== null) lines.push(`- Address: ${reaction.address.from} → ${reaction.address.to}`);
  for (const call of reaction.server) lines.push(...serverLines(call, reaction.live));
  for (const update of reaction.live) lines.push(...serverLines(update));
  lines.push(...reaction.changed.map(changedLine));
  for (const group of reaction.groups) lines.push(`- Page: ${groupText(group)}`);
  if (reaction.groups.length === 0) lines.push('- Page: nothing it shows changed');
  if (reaction.reran.length > 0) lines.push(`- Ran again: ${reaction.reran.join(', ')}`);
  for (const problem of reaction.problems) lines.push('- Error:', ...fenced(problem).map((line) => `  ${line}`));
  return lines;
}

function serverLines(event: ServerEvent, live: readonly ServerEvent[] = []): string[] {
  if (event.type === 'live') {
    const text = `Live: ${liveText(event)}`;
    return event.value === undefined ? [`- ${text}`] : valueLines(text, event.value);
  }
  const call: ServerCall = event;
  const hint = callHint(call);
  const updates = call.updates.length === 0 ? '' : `, updates ${call.updates.join(', ')}`;
  const text = `Server ${callKind(call, live)}: \`${callText(call)}\` ${callOutcome(call)}${updates}`;
  return [...(call.answer === undefined ? [`- ${text}`] : valueLines(text, call.answer)), ...(hint === null ? [] : [`  (${hint})`])];
}

/** `notes[2].done false → true` with its kind and its place. */
function changedLine(entry: Changed): string {
  const source = entry.from.length === 0 ? '' : ` ← ${entry.from.join(', ')}`;
  const times = entry.times === 1 ? '' : `, in ${entry.times} of them`;
  const what = entry.differences.length === 0 ? `${entry.name} was written, and reads the same`
    : entry.differences.map((difference) => differenceText(entry.name, difference)).join('; ');
  return `- ${entry.kind === 'state' ? 'State' : entry.kind === 'derived' ? 'Derived' : 'Data'}: ${what} (${entry.component}${times}, \`${entry.place}\`${source})`;
}

/** `text of <h1> "Checking your app" → "Security" from title (Docs, src/Docs.auwla:80)`. */
export function groupText(group: ChangeGroup): string {
  const verb = group.kind === 'changed' ? '' : ` ${group.kind}`;
  const examples = group.examples.length === 0 ? '' : `${group.kind === 'changed' ? ' ' : ': '}${group.examples.join(group.kind === 'changed' ? '; ' : ', ')}`;
  const more = group.kind === 'changed' && group.times > 1 ? ` (${group.times} times)` : '';
  const reads = group.reads === '' ? '' : ` from \`${group.reads}\``;
  const at = [group.component, group.place === '' ? '' : `\`${group.place}\``].filter((text) => text !== '').join(', ');
  return `${group.what}${verb}${examples}${more}${reads}${at === '' ? '' : ` (${at})`}`;
}
