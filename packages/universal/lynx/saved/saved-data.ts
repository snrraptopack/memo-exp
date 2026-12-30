/**
 * The data an app has shown before, kept for the next time it is needed.
 *
 * On the web a page that is opened again asks the server again, and shows a loading sign until it answers. In a
 * phone's app that is felt at every tab, and without a network the app shows nothing at all. So a native page keeps
 * the last answer to each request. A page that needs one shows it at once, and asks the server for a new one behind
 * it. The answers are saved with the app's other values too, so it also opens with them.
 *
 * **It uses what Auwla's data layer has for this already.** A server that renders a page sends its data along, and
 * the browser takes it over in place of asking again (`serializeState` and `restoreState`). Here the page sends it to
 * itself, as answers of which more is to come (`streamed`). When such a stream ends, each request that took one asks
 * the server itself, with the old answer still showing, and a live source opens its connection again. (`revalidate`
 * alone says the same, and does it only while a server's page is taken over: `verse/auwla-bugs.md`.)
 *
 * That also says which requests are kept: server functions and `$fetch` that read (GET), without headers of their
 * own. A request with a token in its headers is not.
 *
 * **Signing in or out drops everything**, as the next person must not see the last one's data. The page knows of it by
 * the server setting or removing a cookie (`isSignInChange`).
 */
import type { NetworkRequest, NetworkResponsePart } from '../network/messages';
import { whenStill } from '../pages/still';

/** One request's answer, as `serializeState` writes it. */
interface SourceRecord {
  readonly sourceId: string;
  readonly contractId: string;
  readonly requestFingerprint: string;
  readonly snapshot:
    | { readonly status: 'success'; readonly data: unknown; readonly revalidate: boolean; readonly streamed?: boolean }
    | { readonly status: 'error' | 'pending' };
}

interface DataState {
  readonly formatVersion: 1;
  readonly sources: readonly SourceRecord[];
}

/** One request's answer, as it is kept: its data as JSON. */
interface Answer {
  readonly contractId: string;
  readonly text: string;
}

/** The part of Auwla's data runtime this uses. */
export interface KeptRuntime {
  serializeState(): DataState;
  restoreState(state: DataState): void;
  /** No more comes for what was offered: whoever took some of it asks the server now. */
  endStream(): void;
}

/** Where the answers are saved: the app's saved values (`host-storage.ts`). */
export interface SavedPlace {
  read(key: string): string | null;
  write(key: string, text: string): void;
  remove(key: string): void;
}

/** The key they are saved under. `localStorage` leaves it out (`local-storage.ts`). */
export const SAVED_DATA_KEY = 'auwla:saved-data';

/** The most that is kept, in characters: of one answer, and of all. The ones not used the longest go first. */
const LARGEST_ANSWER = 200_000;
const LARGEST_TOTAL = 800_000;

/** How long after the network was last heard the data is looked at, in milliseconds. */
const QUIET = 1500;

/** How long after a page took an old answer the server is asked for the new one, in milliseconds. */
const ASK_AFTER = 300;

/** The contract of a page the server renders, which comes in parts and is not kept. */
const SERVER_PAGE = 'aw-fetch/v1:page:1';

export class SavedData {
  /** Runs as someone signs in or out, after everything kept here was dropped. */
  onForget: (() => void) | undefined;
  /** Each kept answer, by the request's id. The one used last is at the end. */
  private kept = new Map<string, Answer>();
  /** The ones the data runtime has now, waiting for a request that asks for them. */
  private readonly offered = new Map<string, Answer>();
  /** The answers that were on the screen as someone signed in or out: never kept, while they stay on it. */
  private refused = new Set<string>();
  /** The requests on the screen that took one: what they show may be the old answer still. */
  private readonly takers = new Set<string>();
  /** Whether someone has just taken one, and is to ask the server for a new one. */
  private taken = false;
  /** Set while the data runtime writes off what nobody took, for which it goes through all of it. */
  private ending = false;
  /** Whether anything may have come since the data was last looked at. */
  private stale = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: ReturnType<typeof setTimeout> | undefined;
  private offering: ReturnType<typeof setTimeout> | undefined;

  /** `build` names this build of the app: another's data may be of another shape. */
  constructor(private readonly runtime: KeptRuntime, private readonly place: SavedPlace, private readonly build: string, private readonly askAfter = ASK_AFTER) {}

  /** Offer what was saved the last time the app ran. Before its modules load, as they may ask for data. */
  open(): void {
    try {
      const saved = JSON.parse(this.place.read(SAVED_DATA_KEY) ?? 'null') as { build?: unknown; answers?: unknown } | null;
      if (saved?.build === this.build && Array.isArray(saved.answers)) {
        this.kept = new Map(saved.answers as [string, Answer][]);
      }
    } catch {
      // Not what this wrote: as if there were none.
    }
    this.offer(new Set());
  }

  /** Something came from the network. Look at the data once it is quiet. */
  heard(): void {
    this.stale = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), QUIET);
  }

  /** A page is about to leave, and its data with it. */
  pageLeaves(): void {
    if (this.stale) {
      this.collect();
    }
  }

  /** It has left: have its data ready for when it comes back. */
  pageLeft(): void {
    // Its sources end with it, just after. Coalesce rapid tab switches and skip re-stringifying
    // unchanged sources when no network response arrived since the last collect.
    clearTimeout(this.offering);
    this.offering = setTimeout(() => {
      this.offering = undefined;
      this.offer(this.collect(this.stale));
    }, 0);
  }

  /** Look at the data, and save it with the app's values. */
  save(): void {
    clearTimeout(this.timer);
    this.offer(this.collect());
    this.place.write(SAVED_DATA_KEY, JSON.stringify({ build: this.build, answers: [...this.kept] }));
  }

  /** Someone signed in or out: drop everything. */
  forget(): void {
    clearTimeout(this.timer);
    clearTimeout(this.offering);
    this.offering = undefined;
    this.refused = new Set(this.runtime.serializeState().sources.map(({ sourceId }) => sourceId));
    // One that waits is taken back by an offer of nothing: the request then goes to the server, as any does.
    this.runtime.restoreState({
      formatVersion: 1,
      sources: [...this.offered].map(([id, { contractId }]) => ({ sourceId: id, contractId, requestFingerprint: id, snapshot: { status: 'pending' } })),
    });
    this.kept.clear();
    this.offered.clear();
    this.place.remove(SAVED_DATA_KEY);
    this.onForget?.();
  }

  /**
   * The server refused a request: what it asks for is gone, or not for this person. Which one is not told here, and
   * the data runtime goes on showing the old answer. So none that took an old one is kept from this visit.
   */
  wasRefused(): void {
    for (const id of this.takers) {
      this.kept.delete(id);
      this.refused.add(id);
    }
  }

  close(): void {
    clearTimeout(this.timer);
    clearTimeout(this.asking);
    clearTimeout(this.offering);
  }

  /** Keep the answers on the screen now, and give the ids of their requests. */
  private collect(recheck = true): Set<string> {
    if (recheck) {
      this.stale = false;
    }
    const { sources } = this.runtime.serializeState();
    const shown = new Set(sources.map(({ sourceId }) => sourceId));
    this.refused = new Set([...this.refused].filter((id) => shown.has(id)));
    for (const id of this.takers) {
      if (!shown.has(id)) {
        this.takers.delete(id);
      }
    }

    let changed = false;
    for (const { sourceId, contractId, snapshot } of sources) {
      if (snapshot.status !== 'success' || contractId === SERVER_PAGE || this.refused.has(sourceId)) {
        continue;
      }
      const known = this.kept.get(sourceId);
      if (!recheck && known !== undefined && known.contractId === contractId) {
        continue;
      }
      const text = JSON.stringify(snapshot.data);
      this.kept.delete(sourceId);
      if (text.length <= LARGEST_ANSWER) {
        // The same object while the answer is the same, so it is not offered again.
        this.kept.set(sourceId, known?.text === text && known.contractId === contractId ? known : { contractId, text });
        changed = true;
      }
    }

    if (changed) {
      let total = 0;
      for (const { text } of this.kept.values()) {
        total += text.length;
      }
      for (const [id, { text }] of this.kept) {
        if (total <= LARGEST_TOTAL) {
          break;
        }
        this.kept.delete(id);
        total -= text.length;
      }
    }
    return shown;
  }

  /**
   * Have the data runtime ready with each kept answer that is not `shown`. One that is shown must not be offered: a
   * second reader of it would take the older one.
   */
  private offer(shown: ReadonlySet<string>): void {
    for (const id of shown) {
      this.offered.delete(id);
    }
    const sources: SourceRecord[] = [];
    for (const [id, answer] of this.kept) {
      if (!shown.has(id) && this.offered.get(id) !== answer) {
        this.offered.set(id, answer);
        sources.push(this.recordOf(id, answer));
      }
    }
    if (sources.length > 0) {
      this.runtime.restoreState({ formatVersion: 1, sources });
    }
  }

  /** An answer as the data runtime takes it. Its data is only read, and made of its text, as a request takes it. */
  private recordOf(id: string, { contractId, text }: Answer): SourceRecord {
    const taken = () => this.take(id);
    return {
      sourceId: id,
      contractId,
      requestFingerprint: id,
      snapshot: {
        status: 'success',
        get data() {
          // Its own copy each time, as the app may change what it is given.
          return taken() ? JSON.parse(text) as unknown : undefined;
        },
        revalidate: true,
        streamed: true,
      },
    };
  }

  /** The data runtime reads the answer to request `id`. False when no request wants it. */
  private take(id: string): boolean {
    if (this.ending) {
      return false;
    }
    this.offered.delete(id);
    this.takers.add(id);
    if (!this.taken) {
      this.taken = true;
      // Once the page that takes it is on the screen: asking has the app work out that page again, which holds the
      // first look at a long one back.
      this.asking = setTimeout(() => whenStill(() => this.askAnew()), this.askAfter);
    }
    return true;
  }

  /** Have the requests that took an answer ask the server. */
  private askAnew(): void {
    this.taken = false;
    this.ending = true;
    this.runtime.endStream();
    this.ending = false;
    // It has written off the ones nobody took as well.
    const waiting = [...this.offered];
    if (waiting.length > 0) {
      this.runtime.restoreState({ formatVersion: 1, sources: waiting.map(([id, answer]) => this.recordOf(id, answer)) });
    }
  }
}

/** The cookies the server has set since the app started, by name, to tell a new one from the same again. */
const cookies = new Map<string, string>();

/**
 * Whether a response says that who is signed in has changed: one to a request that writes sets a cookie to something
 * new, or any response removes one. A server that only prolongs its cookie with each answer is no such change.
 */
export function isSignInChange(request: Pick<NetworkRequest, 'method'>, part: NetworkResponsePart): boolean {
  if (part.kind !== 'head') {
    return false;
  }
  let changes = false;
  for (const [name, cookie] of part.headers) {
    if (name !== 'set-cookie') {
      continue;
    }
    const [pair = '', ...attributes] = cookie.split(';');
    const separator = pair.indexOf('=');
    const [key, value] = [pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()];
    const isRemoved = value === '' || attributes.some((attribute) => isPast(attribute.trim()));
    const isNew = cookies.get(key) !== value;
    cookies.set(key, value);
    changes ||= isRemoved || (isNew && !/^(?:GET|HEAD)$/i.test(request.method));
  }
  return changes;
}

/** Whether a cookie's attribute says that it is over: `Max-Age=0`, `Expires=Thu, 01 Jan 1970 …`. */
function isPast(attribute: string): boolean {
  const [name = '', value = ''] = attribute.split('=');
  return (/^max-age$/i.test(name) && Number(value) <= 0) || (/^expires$/i.test(name) && Date.parse(value) < Date.now());
}
