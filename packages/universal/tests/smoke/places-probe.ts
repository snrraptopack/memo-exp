/**
 * The travel list's smoke checks, run on the Lynx main thread (`desktop-smoke.js`).
 *
 * As in the todo checks, a windowless host delivers no input, so each check delivers a keystroke,
 * Enter or tap to its element the way Lynx would (`NativeNode.dispatchNative`). The host also
 * clicks the window's menu items itself, between checks, and reads the app back with `read`.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { boxOf, labelOf, nativeClasses, oneWithClass, withClass } from './probe-tree';

/** The pieces of the app the checks read, found by their authored classes. */
function parts(root: NativeNode) {
  const list = oneWithClass(root, 'list');
  const cards = () => withClass(list, 'card');

  /** The card showing the place called `name`. */
  const card = (name: string) => {
    const found = cards().find((candidate) => labelOf(oneWithClass(candidate, 'name')) === name);
    if (found === undefined) {
      throw new Error(`No card shows "${name}".`);
    }
    return found;
  };

  return {
    input: oneWithClass(root, 'input'),
    segments: withClass(root, 'segment'),
    card,
    /** The places on screen, top to bottom. */
    names: () => cards().map((each) => labelOf(oneWithClass(each, 'name'))),
    summary: () => labelOf(oneWithClass(root, 'summary')),
    /** The progress bar's inline style, which holds how much of the list is visited. */
    progress: () => oneWithClass(root, 'progress').getAttribute('style'),
    /** Each filter's count: All, To visit, Visited. */
    counts: () => withClass(root, 'segment-count').map(labelOf),
    /** The chosen filter's label. */
    selected: () => withClass(root, 'segment')
      .filter((segment) => nativeClasses(segment).includes('selected'))
      .map((segment) => labelOf(oneWithClass(segment, 'segment-label'))),
    /** What the list says when the filter shows nothing. */
    empty: () => withClass(list, 'empty-title').map(labelOf),
    /** Whether every card's picture is inlined in the bundle as a JPEG, and fills its box. */
    pictures: () => cards().every((each) => {
      const picture = oneWithClass(each, 'picture');
      return picture.getAttribute('src')?.startsWith('data:image/jpeg;base64,') === true
        && __GetAttributeByName(picture.element!, 'mode') === 'aspectFill';
    }),
  };
}

/** Add, visit, filter and remove places, reading the app after each step. */
export function exercisePlaces(root: NativeNode) {
  const app = parts(root);

  const initial = {
    names: app.names(),
    summary: app.summary(),
    progress: app.progress(),
    counts: app.counts(),
    selected: app.selected(),
    pictures: app.pictures(),
  };

  // Type a place with its country, then press Enter: it joins the top of the list.
  app.input.dispatchNative('input', { detail: { value: 'Lisbon, Portugal' } });
  app.input.dispatchNative('keydown');
  const lisbon = app.card('Lisbon');
  const added = {
    names: app.names(),
    country: labelOf(oneWithClass(lisbon, 'country')),
    summary: app.summary(),
    progress: app.progress(),
    counts: app.counts(),
    pictures: app.pictures(),
  };

  // Mark Kyoto visited: its card gets the visited style, the badge and the pale button.
  oneWithClass(app.card('Kyoto'), 'visit').dispatchNative('click');
  const kyoto = app.card('Kyoto');
  const visited = {
    classes: nativeClasses(kyoto).filter((name) => !name.startsWith('aw-')),
    badge: withClass(kyoto, 'badge-label').map(labelOf),
    button: labelOf(oneWithClass(kyoto, 'visit-label')),
    summary: app.summary(),
    progress: app.progress(),
  };

  // Show the visited places, then remove Santorini from there.
  const [, , visitedFilter] = app.segments;
  visitedFilter!.dispatchNative('click');
  const visitedOnly = { names: app.names(), selected: app.selected() };
  oneWithClass(app.card('Santorini'), 'remove').dispatchNative('click');
  const removed = {
    names: app.names(),
    summary: app.summary(),
    progress: app.progress(),
    counts: app.counts(),
  };

  // Back to every place.
  app.segments[0]!.dispatchNative('click');
  const allAgain = { names: app.names(), selected: app.selected() };

  return { initial, added, visited, visitedOnly, removed, allAgain };
}

/** What the app shows now: read between the host's clicks on the window's menu items. */
export function readPlaces(root: NativeNode) {
  const app = parts(root);

  return {
    names: app.names(),
    selected: app.selected(),
    summary: app.summary(),
    empty: app.empty(),
  };
}

/**
 * The app's second start, in a new window, from the places the first one saved. A place added
 * now, with no country, gets the next id after the saved ones (the host's file shows it).
 */
export function reopenedPlaces(root: NativeNode) {
  const app = parts(root);
  const shown = { names: app.names(), summary: app.summary(), counts: app.counts() };

  app.input.dispatchNative('input', { detail: { value: 'Oslo' } });
  app.input.dispatchNative('keydown');
  const added = {
    names: app.names(),
    country: labelOf(oneWithClass(app.card('Oslo'), 'country')),
    summary: app.summary(),
  };

  return { shown, added };
}

/**
 * Where Lynx lays the app out, as `[left, width]` of each part, in the page's coordinates. The
 * host asks at more than one window width: the app fills a narrow window, and stays a column in
 * the middle of a wide one, with its segments side by side and its cards as wide as the column.
 */
export async function layoutPlaces(root: NativeNode) {
  const app = parts(root);
  const span = async (node: NativeNode) => {
    const box = await boxOf(node);
    return [box.left, box.width];
  };

  return {
    app: await span(root),
    track: await span(oneWithClass(root, 'track')),
    segments: await Promise.all(app.segments.map(span)),
    card: await span(app.card('Lisbon')),
    picture: await span(oneWithClass(app.card('Lisbon'), 'picture')),
    composer: await span(oneWithClass(root, 'composer')),
  };
}

/** The checks the desktop smoke test asks the travel list's page to run (`desktop-smoke.js`). */
export const checks = { exercise: exercisePlaces, layout: layoutPlaces, read: readPlaces, reopened: reopenedPlaces };
