/** The rules for how one page gives way to the next, as classes (`src/css/css-transitions.ts`). */
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cssContext, toLynxCss } from '../src/css/lynx-css.ts';

function told(css: string) {
  const context = cssContext([css]);
  return { css: toLynxCss(css, context), notes: context.notes };
}

it('selects the two pages by classes, by their name, their look and the way they go', () => {
  expect(told('::view-transition-old(page){opacity:0}').css).toBe('.aw-vt-old.aw-vt-n-page{opacity:0}');
  expect(told('::view-transition-new(.slide){opacity:0}').css).toBe('.aw-vt-new.aw-vt-c-slide{opacity:0}');
  expect(told('::view-transition-new(*){opacity:0}').css).toBe('.aw-vt-new{opacity:0}');
  expect(told('::view-transition-new(page.slide.quick){opacity:0}').css).toBe('.aw-vt-new.aw-vt-n-page.aw-vt-c-slide.aw-vt-c-quick{opacity:0}');
  expect(told(':root:active-view-transition-type(back)::view-transition-old(.slide){opacity:0}').css).toBe('.aw-vt-old.aw-vt-c-slide.aw-vt-t-back{opacity:0}');
  expect(told('html:active-view-transition-type(back,left)::view-transition-old(a){opacity:0}').css)
    .toBe('.aw-vt-old.aw-vt-n-a.aw-vt-t-back,.aw-vt-old.aw-vt-n-a.aw-vt-t-left{opacity:0}');
  expect(told('.keep,::view-transition-old(page){opacity:0}').css).toBe('.keep,.aw-vt-old.aw-vt-n-page{opacity:0}');
});

it('has both pages take as long as their group', () => {
  expect(told('::view-transition-group(page){animation-duration:240ms;z-index:2}').css).toBe('.aw-vt-g-page{animation-duration:240ms}');
  expect(told('::view-transition-group(*){animation:move 1s}').css).toBe('.aw-vt-group{animation-duration:1s}');
  expect(told('::view-transition-group(bar){animation:none;z-index:10}').css).toBe('');
});

it('leaves out where a browser puts its pictures, and what has no such thing here', () => {
  expect(told('::view-transition-old(page){top:var(--aw-shift,0px);width:auto;height:auto;mix-blend-mode:normal;opacity:0}').css).toBe('.aw-vt-old.aw-vt-n-page{opacity:0}');
  expect(told(':root{view-transition-name:none}::view-transition{pointer-events:none}.a:active-view-transition{top:0}.pages{view-transition-name:page}').css).toBe('');
});

it('has the old page lie over the new one where its rule says so', () => {
  const { css, notes } = told(':root:active-view-transition-type(back)::view-transition-old(.push){z-index:1;animation-name:out}');
  expect(css).not.toContain('z-index');
  expect(notes.oldOver).toEqual([['aw-vt-old', 'aw-vt-c-push', 'aw-vt-t-back']]);
  expect(told('::view-transition-old(page){z-index:0;opacity:0}').notes.oldOver).toBeUndefined();
});

it('knows every rule of the looks that come with Auwla', () => {
  const { css } = told(readFileSync(new URL('../../runtime/transitions.css', import.meta.url), 'utf8'));
  expect(css).not.toContain('view-transition');
  for (const look of ['fade', 'slide', 'push', 'rise']) {
    expect(css).toContain(`.aw-vt-old.aw-vt-c-${look}{animation:`);
    expect(css).toContain(`.aw-vt-new.aw-vt-c-${look}{animation:`);
  }
  // Going back changes the movement alone, so a time that an app gives counts for both ways.
  expect(css).toContain('.aw-vt-new.aw-vt-c-slide.aw-vt-t-back{animation-name:aw-slide-in-left}');
});
