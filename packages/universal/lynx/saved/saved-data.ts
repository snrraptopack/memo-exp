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
 *
 * **An update of the app keeps them**, so that the new version opens without a network too. Its pages may want data of
 * another shape than the version before did. An answer that an earlier build of the app saved is therefore on trial: when
 * an update of the page fails while it shows one, all of them are dropped, and the page asks the server (`failed`). An app
 * that knows of the change gives its data another version (`keepData: { version: 2 }`), and starts with none.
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
  /** The build of the app that got it. */
  readonly build: string;
}

/** The part of Auwla's data runtime this uses. */
export interface KeptRuntime {
  serializeState(): DataState;
  restoreState(state: DataState): void;
  /** No more comes for what was offered: whoever took some of it asks the server now. */
  endStream(): void;
  /** Forget every answer there is, and have what is on the screen ask the server. */
  reload(): void;
  /** The text of an answer that `serializeState` gives, where it is known without going through its data. */
  textOf(snapshot: object): string | undefined;
  /** `data` was made of `text`. */
  remember(data: unknown, text: string): void;
}

/** Whose answers they are. */
export interface SavedFor {
  /** The server they came from, and the version of the data that the app names. Another's are not used at all. */
  readonly source: string;
  /** This build of the app: an earlier one's answers may be of another shape. */
  readonly build: string;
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
  /** Runs as the page ends. */
  onClose: (() => void) | undefined;
  private isClosed = false;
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

  constructor(private readonly runtime: KeptRuntime, private readonly place: SavedPlace, private readonly owner: SavedFor, private readonly askAfter = ASK_AFTER) {}

  /** Offer what was saved the last time the app ran. Before its modules load, as they may ask for data. */
  open(): void {
    try {
      const saved = JSON.parse(this.place.read(SAVED_DATA_KEY) ?? 'null') as { source?: unknown; answers?: unknown } | null;
      if (saved?.source === this.owner.source && Array.isArray(saved.answers)) {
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
    this.place.write(SAVED_DATA_KEY, JSON.stringify({ source: this.owner.source, answers: [...this.kept] }));
  }

  /** Someone signed in or out: drop everything. */
  forget(): void {
    this.refused = new Set(this.runtime.serializeState().sources.map(({ sourceId }) => sourceId));
    this.drop();
    this.onForget?.();
  }

  /**
   * An update of the page failed. If a request on the screen took an answer of an earlier build, that may be of a shape
   * the app does not know any more: drop all there are, and ask the server. Whether it did so.
   */
  failed(): boolean {
    if (this.isClosed || ![...this.takers].some((id) => (this.kept.get(id)?.build ?? this.owner.build) !== this.owner.build)) {
      return false;
    }
    this.takers.clear();
    clearTimeout(this.asking);
    this.taken = false;
    this.drop();
    // The pages that rest behind this one may show some of it too.
    this.onForget?.();
    this.runtime.reload();
    return true;
  }

  private drop(): void {
    clearTimeout(this.timer);
    clearTimeout(this.offering);
    this.offering = undefined;
    // One that waits is taken back by an offer of nothing: the request then goes to the server, as any does.
    this.runtime.restoreState({
      formatVersion: 1,
      sources: [...this.offered].map(([id, { contractId }]) => ({ sourceId: id, contractId, requestFingerprint: id, snapshot: { status: 'pending' } })),
    });
    this.kept.clear();
    this.offered.clear();
    this.place.remove(SAVED_DATA_KEY);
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
    this.isClosed = true;
    this.onClose?.();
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
      const text = this.runtime.textOf(snapshot) ?? JSON.stringify(snapshot.data);
      this.kept.delete(sourceId);
      if (text.length <= LARGEST_ANSWER) {
        // The same object while the answer is the same, so it is not offered again.
        this.kept.set(sourceId, known?.text === text && known.contractId === contractId ? known : { contractId, text, build: this.owner.build });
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
    const read = (): unknown => {
      const data = JSON.parse(text) as unknown;
      this.runtime.remember(data, text);
      return data;
    };
    const taken = () => this.take(id);
    return {
      sourceId: id,
      contractId,
      requestFingerprint: id,
      snapshot: {
        status: 'success',
        get data() {
          // Its own copy each time, as the app may change what it is given.
          return taken() ? read() : undefined;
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
