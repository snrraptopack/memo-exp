/** The short numbers of a page written as text, and how a browser reads them back (`text-numbers.ts`). */
import { expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { carriesCreations, collectCreations } from '../src/adoption';
import { NEXT_ROW, TextNumbers } from '../src/text-numbers';

const document = new Window().document as unknown as Document;

function read(html: string): Record<string, string> {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const pool = new Map<string, Node>();
  collectCreations(holder.firstChild, null, pool);
  return Object.fromEntries([...pool].map(([id, node]) => [id, (node as Element).id || node.textContent!]));
}

it('completes a number with the region of the numbered element around it', () => {
  expect(read(`<!--.0--><main id="a"><div><!--.3b0--><ul id="b"><!--.1r0v--><li id="c"><!--.2--><i id="d"></i></li></ul></div></main><!--.1--><p id="e"></p>`))
    .toEqual({ '0': 'a', '3b0:0': 'b', '3b0:1r0v:0': 'c', '3b0:1r0v:2': 'd', '1': 'e' });
});

it('gives a row after another the next number, also where the parser adds a tbody', () => {
  expect(read(`<!--.0--><ul id="a"><!--.1r8--><li id="b"></li>${NEXT_ROW}<li id="c"></li>${NEXT_ROW}<li id="d"></li></ul>`))
    .toEqual({ '0': 'a', '1r8:0': 'b', '1r9:0': 'c', '1r10:0': 'd' });
  expect(read(`<!--.0--><table id="a"><!--.1r0v--><tr id="b"></tr>${NEXT_ROW}<tr id="c"></tr></table>`))
    .toEqual({ '0': 'a', '1r0v:0': 'b', '1r1v:0': 'c' });
});

it('tells the roots of one program apart, and takes a whole number as it is', () => {
  expect(read('<!--.0--><main id="a"><!--.2v.0--><b id="b"></b><!--.2v.1--><b id="c"></b><!--[7v:0--><b id="d"><!--[7v:3--><i id="e"></i></b></main>'))
    .toEqual({ '0': 'a', '2v:0.0': 'b', '2v:0.1': 'c', '7v:0': 'd', '7v:3': 'e' });
});

it('completes the first node of a region in a whole number too', () => {
  // What a page written as text shows inside a view's region (`{shown}{all}`, sharing one text).
  expect(read('<!--.0--><main id="a"><!--[4v--><b id="b"><!--.1v--><i id="c"></i></b><!--[5r0v--><b id="d"></b><!--.--><b id="e"></b></main>'))
    .toEqual({ '0': 'a', '4v:0': 'b', '4v:1v:0': 'c', '5r0v:0': 'd', '5r1v:0': 'e' });
});

it('finds numbers of either kind, and none in other comments', () => {
  const holder = document.createElement('div');
  for (const [html, carries] of [['<i></i><!--.0--><b></b>', true], ['<i></i><!--[4v:0--><b></b>', true], ['<i></i><!--.x--><!--...--><!--3-->', false]] as const) {
    holder.innerHTML = html;
    expect(carriesCreations(holder.firstChild!)).toBe(carries);
  }
});

it('writes a number from the element it is in, and a view a whole one', () => {
  const numbers = new TextNumbers(undefined);
  expect(numbers.claim()).toBe('.0');
  const inside = numbers.region(true);
  const beside = numbers.region(false);
  inside.build('r2', () => {
    expect(numbers.claim()).toBe('.1r2');
    expect(numbers.region(true).whole.id).toBe('1r2:1');
    expect(numbers.region(false).whole.id).toBe('1r2:2');
    // What a view numbers is whole, and so is what is written as text inside it.
    expect(numbers.next()).toBe('1r2:3');
    numbers.within('1r2:2v', () => expect(numbers.claim()).toBe('[1r2:2v'));
    expect(numbers.claim()).toBe('.1r2:4');
  });
  expect(beside.first('v')).toBe('<!--.2v');
  expect(numbers.claim()).toBe('.3');
});
