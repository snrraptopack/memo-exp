/**
 * The commands of WebGL are read by a player on each platform, in its own language. Here each player is compared with the
 * page's list, so that a command added there, or moved, cannot be forgotten in one of them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'bun:test';
import { SHAPES } from '../elements/webgl/commands.ts';

const read = (path: string) => readFileSync(join(import.meta.dir, '..', path), 'utf8');

/** `copyTexImage2D` as a constant is called: `COPY_TEX_IMAGE2_D`. */
const constant = (name: string) => name.replace(/[A-Z]/g, '_$&').toUpperCase();

/** The players there are. An iPhone's and a desktop's come here too. */
const PLAYERS = {
  Android: { file: 'elements/webgl/android/GlCommands.java', number: /static final int ([A-Z0-9_]+) = (\d+);/g, does: (name: string) => new RegExp(`case ${name}:([^]*?)(?=\\n {12}(?:case|default)|$)`) },
};

for (const [platform, { file, number, does }] of Object.entries(PLAYERS)) {
  it(`${platform} knows each command by the number that a page writes`, () => {
    const numbers = [...read(file).matchAll(number)].filter(([, name]) => name !== 'MOST_KEPT').map(([, name, value]) => `${value} ${name}`);
    expect(numbers).toEqual([...SHAPES.keys()].map((name, index) => `${index} ${constant(name)}`));
  });

  it(`${platform} takes from each command what is written in it`, () => {
    const code = read(file);
    const wrong = [...SHAPES].flatMap(([name, shape]) => {
      const done = does(constant(name)).exec(code)?.[1];
      if (done === undefined) {
        return [`${name} is not done`];
      }
      if (shape === '*') {
        return [];
      }
      // `i(0)`, `is(1)` and `name(2)` are whole numbers, and `f(3)` is one with a fraction. A list stands for all from there on.
      const taken: string[] = [];
      for (const [, kind, at] of done.matchAll(/\b(i|is|name|text|f|floats|ints)\((\d+)\)/g)) {
        const letter = kind === 'f' || kind === 'floats' ? 'f' : 'i';
        for (let index = Number(at); index < (kind === 'floats' || kind === 'ints' ? shape.length : Number(at) + 1); index++) {
          taken[index] = letter;
        }
      }
      return taken.join('') === shape ? [] : [`${name} takes ${taken.join('')} and is given ${shape}`];
    });
    expect(wrong).toEqual([]);
  });
}
