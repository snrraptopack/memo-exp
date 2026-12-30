/** Which part of a value a name, a path or a question is (`places.ts`), apart from the proof that asks. */
import { describe, expect, it } from 'bun:test';
import { parse, walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { ANYWHERE, ITSELF, Visited, amongArguments, inElements, inProperty, inside, partOf, takenBy, textOf, under, type Place } from './places';

const at = (...keys: (string | null)[]): Place => ({ keys, within: false });
const allIn = (...keys: (string | null)[]): Place => ({ keys, within: true });

/** What `name` gets of the value, in `const <pattern> = value`. */
function taken(pattern: string, name: string) {
  const { program } = parse(`const ${pattern} = value;`, { lang: 'ts', sourceType: 'module' });
  let whole: Node | null = null;
  let part: Node | null = null;

  walk(program, {
    VariableDeclarator(node) {
      whole = node.id;
    },
    // The last one of that name is where it is declared, and not a key.
    Identifier(node) {
      if (node.name === name) part = node;
    },
  });
  return takenBy(whole!, part!);
}

describe('the part of a value that a name in a pattern gets', () => {
  it('is what its keys lead to', () => {
    expect(taken('user', 'user').place).toEqual(ITSELF);
    expect(taken('{ user }', 'user').place).toEqual(at('user'));
    expect(taken('{ user: { name: said } }', 'said').place).toEqual(at('user', 'name'));
    expect(taken('[, { user }]', 'user').place).toEqual(at('1', 'user'));
    expect(taken('{ ["user"]: one }', 'one').place).toEqual(at('user'));
    expect(taken('{ [key]: one }', 'one').place).toEqual(at(null));
  });

  it('is all that the others leave, of a rest', () => {
    const { place, rest } = taken('{ user, "at": when, ...others }', 'others');
    expect(rest).toBe('object');
    expect(place.keys).toEqual([]);
    expect(place.within).toBe(true);
    expect([...place.except!]).toEqual(['user', 'at']);

    expect(taken('[one, ...more]', 'more')).toMatchObject({ place: allIn(), rest: 'list' });
    expect(taken('{ list: [one, ...more] }', 'more')).toMatchObject({ place: allIn('list'), rest: 'list' });
  });

  it('is one of any element, where a rest of a list is taken apart again', () => {
    expect(taken('[one, ...[two]]', 'two').place).toEqual(at(null));
  });

  it('has the values that stand in for a missing one, each with its own part', () => {
    const { place, defaults } = taken('{ box: { user = first } = second }', 'user');
    expect(place).toEqual(at('box', 'user'));
    expect(defaults.map((entry) => [is.Identifier(entry.value) ? entry.value.name : null, entry.place])).toEqual([['second', at('user')], ['first', ITSELF]]);
  });
});

describe('a part of a part', () => {
  it('adds up the keys', () => {
    expect(under(['props'], at('user', 'name'))).toEqual(at('props', 'user', 'name'));
    expect(partOf(at('box'), null, at('user'))).toEqual(at('box', 'user'));
  });

  it('is not in a rest that leaves it out, and the rest itself is a new object', () => {
    const { place, rest } = taken('{ user, ...others }', 'others');
    expect(partOf(place, rest, at('user', 'name'))).toBeNull();
    expect(partOf(place, rest, at('at', 'name'))).toEqual(at('at', 'name'));
    expect(partOf(place, rest, ITSELF)).toBeNull();
    expect(partOf(place, rest, ANYWHERE)).toBe(place);
    // A key that the code does not tell may be any that is there.
    expect(partOf(place, rest, at(null))).toEqual(at(null));
  });

  it('counts from another start in the rest of a list', () => {
    const { place, rest } = taken('[one, ...more]', 'more');
    expect(partOf(place, rest, at('0', 'name'))).toEqual(at(null, 'name'));
    expect(partOf(place, rest, ITSELF)).toBeNull();
  });
});

describe('a question asked of a value', () => {
  it('goes to the property that it names, or that it may name', () => {
    expect(inProperty(at('user', 'name'), 'user')).toEqual(at('name'));
    expect(inProperty(at('user', 'name'), 'other')).toBeNull();
    expect(inProperty(at('user'), null)).toEqual(ITSELF);
    expect(inProperty(at(null, 'name'), 'user')).toEqual(at('name'));
    expect(inProperty(ITSELF, 'user')).toBeNull();
    expect(inProperty(ANYWHERE, 'user')).toEqual(ANYWHERE);
  });

  it('leaves out what a rest left out, and only that', () => {
    const { place } = taken('{ user, ...others }', 'others');
    expect(inProperty(place, 'user')).toBeNull();
    expect(inProperty(place, 'at')).toEqual(ANYWHERE);
    expect(inProperty(place, null)).toEqual(ANYWHERE);
  });

  it('is about what is in the value alone, once the value itself was looked at', () => {
    // `{ user }`, where `user` is read: what counts is only what may be in the data.
    expect(inside(ANYWHERE)).toEqual(allIn(null));
    expect(inside(ITSELF)).toEqual(allIn(null));
    expect(inside(at('name'))).toEqual(at('name'));
    const { place } = taken('{ user, ...others }', 'others');
    expect(inside(place)).toBe(place);
  });

  it('finds the elements of a list elsewhere in one that was made of it', () => {
    expect(inElements(at('0', 'name'))).toEqual(at(null, 'name'));
    expect(inElements(ANYWHERE)).toEqual(allIn(null));
  });

  it('finds an argument by its index among all of them', () => {
    expect(amongArguments(at('0', 'name'), 2)).toEqual(at('2', 'name'));
    expect(amongArguments(at(null), 2)).toEqual(at(null));
    expect(amongArguments(at('length'), 2)).toBeNull();
    expect(amongArguments(ANYWHERE, 2)).toEqual(ANYWHERE);
  });
});

describe('what was looked at already', () => {
  const value = {};

  it('is not looked at again, for the same or for less', () => {
    const visited = new Visited();
    visited.begin();
    expect(visited.enter(value, at('user'), 'either')).toEqual(at('user'));
    expect(visited.enter(value, at('user'), 'either')).toBeNull();
    // A request is one of the two that `either` looks for. The other way round there is more to look for.
    expect(visited.enter(value, at('user'), 'request')).toBeNull();
    expect(visited.enter(value, at('name'), 'request')).toEqual(at('name'));
    expect(visited.enter(value, at('name'), 'either')).toEqual(at('name'));
    expect(visited.enter({}, at('user'), 'either')).toEqual(at('user'));
  });

  it('is all of a value, once all of it was asked for', () => {
    const visited = new Visited();
    visited.begin();
    expect(visited.enter(value, ANYWHERE, 'either')).toEqual(ANYWHERE);
    expect(visited.enter(value, at('user', 'name'), 'either')).toBeNull();
  });

  it('comes to an end where each place leads to a longer one', () => {
    const visited = new Visited();
    visited.begin();
    let place: Place | null = at('name');
    let steps = 0;
    // `last(node.next)`: it is asked for `next.name`, then for `next.next.name`, and so on.
    while (place !== null && steps < 100) {
      place = visited.enter(value, place, 'either');
      if (place !== null) place = under(['next'], place);
      steps++;
    }
    expect(steps).toBeLessThan(20);
  });
});

it('tells places apart by their keys, by what is in them and by what they leave out', () => {
  const { place } = taken('{ user, ...others }', 'others');
  const places = [ITSELF, ANYWHERE, place, at('a'), at('a', 'b'), at('a.b'), at(null), at('?'), allIn('a')];
  expect(new Set(places.map(textOf)).size).toBe(places.length);
});
