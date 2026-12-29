/**
 * Says at a build which styles of the app a native page does not show, with the file and the line of each:
 *
 *     src/theme.css:12: columns: 2
 *     fancy-cards/style.css:3, 40: mix-blend-mode: multiply
 *
 * A style in a package is told of as the app's own are, and by what it says: which package it is makes no difference to what
 * Lynx can draw. What counts as not shown is in `css/css-unseen.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { unseenIn, type Unseen } from '../css/css-unseen.ts';
import type { StylePiece } from './style-files.ts';

/** How many are listed at once. A package made for browsers may have hundreds. */
const MOST = 20;

/** Auwla's own looks for `<Transition>`, which a native page shows in another way where it has to (`css/css-transitions.ts`). */
const OWN_STYLES = /[\\/]runtime[\\/]transitions\.css$/;

/** What each file was told of already, as a build is made again after each change. */
const told = new Set<string>();

/** The styles in the files of `pieces` that are not shown: a line for each style, with all the places in one file that say it. */
export function unseenStyles(pieces: readonly StylePiece[], root: string): string[] {
  return [...new Set(pieces.map(({ source }) => source))].flatMap((source) => {
    if (!existsSync(source)) {
      return [];
    }
    const text = readFileSync(source, 'utf8');
    const places = new Map<string, { readonly on: Unseen['on']; readonly lines: Set<number> }>();
    for (const { line, text: style, on } of unseenIn(source.endsWith('.css') ? text : stylesOnly(text))) {
      const known = places.get(style);
      if (known === undefined) {
        places.set(style, { on, lines: new Set([line]) });
      } else {
        known.lines.add(line);
      }
    }
    const file = nameOf(source, root);
    return [...places].map(([style, { on, lines }]) => `${file}:${[...lines].join(', ')}: ${style}${on === undefined ? '' : ` (${on})`}`);
  });
}

/** Say it, once for each style in a file. */
export function warnOfUnseen(pieces: readonly StylePiece[], root: string): void {
  const untold = unseenStyles(pieces.filter(({ source }) => !OWN_STYLES.test(source)), root).filter((place) => {
    // Its line may be another after a change, and it is the same style still.
    const [, file, style] = /^(.*?):[\d, ]+: ([^]*)$/.exec(place)!;
    const key = `${root}\n${file}\n${style}`;
    const isTold = told.has(key);
    told.add(key);
    return !isTold;
  });
  if (untold.length === 0) {
    return;
  }
  const listed = untold.slice(0, MOST);
  const more = untold.length - listed.length;
  console.warn(`auwla: a native page does not show these styles as they are written:\n  ${listed.join('\n  ')}${more === 0 ? '' : `\n  and ${more} more`}`);
}

/** A file of the project by its way from there, and one of a package by the name that it is imported by. */
function nameOf(source: string, root: string): string {
  const [, inPackage] = /^.*[\\/]node_modules[\\/](.*)$/.exec(source) ?? [];
  return (inPackage ?? relative(root, source)).replaceAll('\\', '/');
}

/** An `.auwla` file with nothing but what is in its `<style>`s, each on its line. */
function stylesOnly(text: string): string {
  let styles = '';
  let from = 0;
  for (const { index, 1: opening, 2: css } of text.matchAll(/(<style\b[^>]*>)([^]*?)<\/style>/g)) {
    const begins = index + opening!.length;
    styles += `${blank(text.slice(from, begins))}${css}`;
    from = begins + css!.length;
  }
  return styles;
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}
