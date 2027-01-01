/** The parts of the docs, as they stand in the bar at the top. */

export type PartId = 'learn' | 'server' | 'devices' | 'reference';

export interface Part {
  id: PartId;
  name: string;
  /** The page it opens with. */
  path: string;
}

export const PARTS: Part[] = [
  { id: 'learn', name: 'Learn', path: '/docs' },
  { id: 'server', name: 'Server', path: '/docs/server' },
  { id: 'devices', name: 'Devices', path: '/docs/native' },
  { id: 'reference', name: 'Reference', path: '/docs/reference/runtime' },
];

/** The part a page of the docs belongs to. Pages of no other part are for learning. */
export function partOf(path: string): PartId {
  const page = path.slice('/docs/'.length);
  if (page.startsWith('reference/')) {
    return 'reference';
  }
  if (page === 'native' || page.startsWith('native/')) {
    return 'devices';
  }
  if (page.startsWith('server') || page.startsWith('targets/') || page === 'deploying' || page === 'dates-and-languages') {
    return 'server';
  }
  return 'learn';
}
