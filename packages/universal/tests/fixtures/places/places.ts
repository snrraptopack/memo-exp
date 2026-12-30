/**
 * The travel list's data: a place, its picture, and the places a first start shows.
 *
 * Each picture is an image file next to this module. The bundler turns each import into the URL
 * the app shows: a file the web build serves, or the picture itself inlined into a Lynx bundle.
 */
import banff from './images/banff.jpg';
import horizon from './images/horizon.jpg';
import kyoto from './images/kyoto.jpg';
import marrakech from './images/marrakech.jpg';
import patagonia from './images/patagonia.jpg';
import reykjavik from './images/reykjavik.jpg';
import santorini from './images/santorini.jpg';

/** The pictures by name. A saved place keeps the name, since a URL changes with every build. */
export const PICTURES = {
  banff,
  horizon,
  kyoto,
  marrakech,
  patagonia,
  reykjavik,
  santorini,
} as const;

export type PictureName = keyof typeof PICTURES;

export type Place = {
  id: number;
  name: string;
  /** Empty when the person adding it didn't say. */
  country: string;
  picture: PictureName;
  visited: boolean;
};

/** Which places the list shows. */
export type Filter = 'all' | 'toVisit' | 'visited';

/** The places of a first start, before any are saved. */
export const FIRST_PLACES: readonly Place[] = [
  { id: 1, name: 'Kyoto', country: 'Japan', picture: 'kyoto', visited: false },
  { id: 2, name: 'Santorini', country: 'Greece', picture: 'santorini', visited: true },
  { id: 3, name: 'Banff', country: 'Canada', picture: 'banff', visited: false },
  { id: 4, name: 'Marrakech', country: 'Morocco', picture: 'marrakech', visited: false },
  { id: 5, name: 'Reykjavík', country: 'Iceland', picture: 'reykjavik', visited: true },
  { id: 6, name: 'Patagonia', country: 'Argentina', picture: 'patagonia', visited: false },
];

/**
 * A place from what the person typed: `Lisbon, Portugal` is Lisbon in Portugal, and `Lisbon`
 * alone has no country yet. A new place gets the horizon picture.
 */
export function placeFrom(text: string, id: number): Place | null {
  const [name = '', ...rest] = text.split(',');
  const trimmedName = name.trim();
  if (trimmedName === '') {
    return null;
  }

  return {
    id,
    name: trimmedName,
    country: rest.join(',').trim(),
    picture: 'horizon',
    visited: false,
  };
}

/** One past the largest id in `places`, so a new place's id never repeats a saved one. */
export function nextIdAfter(places: readonly Place[]): number {
  let largest = 0;
  for (const place of places) {
    largest = Math.max(largest, place.id);
  }

  return largest + 1;
}
