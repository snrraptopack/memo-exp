/**
 * Parts of a value. The proof of what can wait (`reach.ts`) asks whether a request can stand at one, and follows it from the
 * code that reads it back to the value it was put in: `others.user.name`, where `const { theme, ...others } = props`, is
 * the part `user` of `props`, and so of the attributes of each `<Card …>`.
 */
import type { Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { contains } from './reach-helpers';

/** A part of a value. With no keys and not `within`, it is the value itself. */
export interface Place {
  /** The keys that lead to it. Null for one that the code does not tell (`rows[index]`). */
  readonly keys: readonly (string | null)[];
  /** All that is in it counts as well, at any depth. */
  readonly within: boolean;
  /** But not what is under these keys of it. */
  readonly except?: ReadonlySet<string>;
}

export const ITSELF: Place = { keys: [], within: false };
export const ANYWHERE: Place = { keys: [], within: true };
/** At any depth, and not the value itself. */
const INSIDE: Place = { keys: [null], within: true };

export function isItself(place: Place): boolean {
  return place.keys.length === 0 && !place.within;
}

/** What there is left to look at of `place` in a value that was looked at itself. */
export function inside(place: Place): Place {
  return place.keys.length > 0 || place.except !== undefined ? place : INSIDE;
}

/** `place` as a part of a value in which `keys` lead to what it was a part of. */
export function under(keys: readonly (string | null)[], place: Place): Place {
  return { ...place, keys: [...keys, ...place.keys] };
}

/** `place` of a list that `slice`, `filter`, `sort` and the like made of another, as a place in that one, where its elements stand elsewhere. */
export function inElements(place: Place): Place {
  return place.keys.length > 0 ? { ...place, keys: [null, ...place.keys.slice(1)] } : { keys: [null], within: true };
}

/** What `place` is of the property `key`, or null where it is not in that property. A null `key` may be any. */
export function inProperty(place: Place, key: string | null): Place | null {
  if (place.keys.length > 0) {
    const [first, ...rest] = place.keys;
    return first === null || key === null || first === key ? { ...place, keys: rest } : null;
  }

  return place.within && (key === null || !place.except?.has(key)) ? ANYWHERE : null;
}

/** A place of the list that `...given` makes of the arguments from `index` on, as one of all the arguments. */
export function amongArguments(place: Place, index: number): Place | null {
  const [first, ...rest] = place.keys;
  if (first === undefined || first === null) return place;

  const at = Number(first);
  return Number.isInteger(at) ? { ...place, keys: [String(index + at), ...rest] } : null;
}

/** The key a member expression reads, or null when the code does not tell. */
export function memberKey(member: Extract<Node, { type: 'MemberExpression' }>): string | null {
  return keyOf(member.property, member.computed);
}

/** The key that a property of an object or of a pattern names, or null when the code does not tell. */
export function propertyName(property: { readonly key: Node; readonly computed: boolean }): string | null {
  return keyOf(property.key, property.computed);
}

function keyOf(key: Node, computed: boolean): string | null {
  if (is.Literal(key)) return typeof key.value === 'string' || typeof key.value === 'number' ? String(key.value) : null;
  return !computed && is.Identifier(key) ? key.name : null;
}

/** What a name gets of the value that a pattern takes apart. */
export interface Taken {
  /** The part that it is. Of a rest, all that is in the part it was made from but what the pattern gives to other names. */
  readonly place: Place;
  /** `...others`: an object or a list of its own, and never a part of the value itself. */
  readonly rest: 'object' | 'list' | null;
  /** The values that stand in for a missing one, with what the name gets of each. */
  readonly defaults: readonly { readonly value: Expression; readonly place: Place }[];
}

/** What `name` gets of the value given to `pattern`, which may be the name itself. */
export function takenBy(pattern: Node, name: Node): Taken {
  const keys: (string | null)[] = [];
  const defaults: { value: Expression; from: number }[] = [];
  let rest: Taken['rest'] = null;
  let except: ReadonlySet<string> | undefined;
  // `[one, ...[two]]` takes the rest apart again, whose elements stand elsewhere in the whole list.
  let moved = false;

  for (let part: Node | null = pattern; part !== null && part !== name;) {
    if (is.AssignmentPattern(part)) {
      defaults.push({ value: part.right, from: keys.length });
      part = part.left;
    } else if (is.ObjectPattern(part)) {
      const property: Node | undefined = part.properties.find((one) => contains(one, name));

      if (is.RestElement(property)) {
        rest = 'object';
        except = new Set(part.properties.flatMap((one) => is.RestElement(one) ? [] : propertyName(one) ?? []));
        part = property.argument;
      } else {
        keys.push(is.Property(property) && !moved ? propertyName(property) : null);
        moved = false;
        part = is.Property(property) ? property.value : null;
      }
    } else if (is.ArrayPattern(part)) {
      const index: number = part.elements.findIndex((one) => one !== null && contains(one, name));
      const element: Node | null = part.elements[index] ?? null;

      if (is.RestElement(element)) {
        moved = true;
        rest = element.argument === name ? 'list' : null;
        part = element.argument;
      } else {
        keys.push(moved ? null : String(index));
        moved = false;
        part = element;
      }
    } else {
      // `constructor(private user = …)`.
      part = is.TSParameterProperty(part) ? part.parameter : null;
    }
  }

  const from = (start: number): Place => {
    const own = keys.slice(start);
    return rest === null ? { keys: own, within: false } : { keys: own, within: true, ...(except === undefined ? {} : { except }) };
  };

  return { place: from(0), rest, defaults: defaults.map((entry) => ({ value: entry.value, place: from(entry.from) })) };
}

/**
 * What `asked`, a part of a name, is of the value that the name got `place` of (`Taken`), or null where the name does not have
 * it: a rest leaves out what other names got, and is an object of its own itself.
 */
export function partOf(place: Place, rest: Taken['rest'], asked: Place): Place | null {
  if (rest === null) return under(place.keys, asked);

  const [first, ...others] = asked.keys;
  if (first === undefined) return asked.within ? place : null;
  // The rest of a list counts from 0 again.
  if (rest === 'list') return under([...place.keys, null], { ...asked, keys: others });
  return first !== null && place.except?.has(first) ? null : under(place.keys, asked);
}

/** What the proof looks for: a request or the marker of one that is waited for, or the request itself, which no guard keeps to itself. */
export type Wanted = 'either' | 'request';

/** A place of more keys than this is a long one. After so many of one name, all that is in it counts. */
const SHORT = 2;
const MOST_LONG = 8;
const ALL = textOf(ANYWHERE);

/** Places of a name, or of what a function returns, that a question went to, by what it looked for. */
interface Seen {
  readonly either: Set<string>;
  readonly request: Set<string>;
  /** How many long places the question in progress went to, and which question that was. */
  long: number;
  question: number;
}

/**
 * What a question has looked at so far, with all that it led to. Of a question that found nothing, none of that is one
 * either. So the next question goes on with the same, as long as there is no new fact.
 */
export class Visited {
  readonly #seen = new Map<object, Seen>();
  #question = 0;

  /** `escaping`: it asks what code outside the graph gets to see (`#escaped`, `reach.ts`). */
  constructor(readonly escaping = false) {}

  /** The next question begins. */
  begin(): void {
    this.#question++;
  }

  /**
   * What to look for in `value`, asked for `place` of it, or null where that was done. A function that calls itself with a part
   * of what it was given (`last(node.next)`) leads to a longer place each time. That comes to an end by asking for all.
   */
  enter(value: object, place: Place, wanted: Wanted): Place | null {
    let seen = this.#seen.get(value);
    if (seen === undefined) this.#seen.set(value, seen = { either: new Set(), request: new Set(), long: 0, question: 0 });

    if (seen.question !== this.#question) {
      seen.question = this.#question;
      seen.long = 0;
    }

    const { either, request } = seen;
    const asked = place.keys.length > SHORT && seen.long++ >= MOST_LONG ? ANYWHERE : place;
    const text = textOf(asked);
    // A request is one of the two that `either` looks for.
    const done = (places: ReadonlySet<string>): boolean => places.has(ALL) || places.has(text);
    if (done(either) || (wanted === 'request' && done(request))) return null;

    seen[wanted].add(text);
    return asked;
  }
}

/** The same for the same place, and for no other. */
export function textOf({ keys, within, except }: Place): string {
  let text = within ? '*' : '=';
  for (const key of keys) text += key === null ? '\n?' : `\n.${key}`;
  if (except !== undefined) for (const key of except) text += `\n-${key}`;
  return text;
}
