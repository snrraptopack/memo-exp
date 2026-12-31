/** `<progress>` and `<meter>`: how full the bar is, what color it has, and an app's own look for it (`elements/progress/`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { doneOf, meterOf, mostOf, partOf, verdictOf, type Read } from '../../elements/progress/reading';
import { endPage, flushPage, html, notesOf, startPage, styled, type FakeElement, type Node } from './drawn-page';

await import('../../elements/form/fields');
await import('../../elements/progress/progress');

const having = (attributes: Readonly<Record<string, string>>): Read => (name) => attributes[name] ?? null;

describe('what the attributes say', () => {
  it('is how much is done, of 1 unless there is a `max`', () => {
    expect([doneOf(having({ value: '0.25' })), mostOf(having({}))]).toEqual([0.25, 1]);
    expect([doneOf(having({ value: '30', max: '50' })), mostOf(having({ max: '50' }))]).toEqual([30, 50]);
    // Never more than all of it, or less than nothing, and what is no number is nothing.
    expect(doneOf(having({ value: '9', max: '5' }))).toBe(5);
    expect(doneOf(having({ value: '-3' }))).toBe(0);
    expect(doneOf(having({ value: 'most' }))).toBe(0);
    expect(mostOf(having({ max: '-4' }))).toBe(1);
  });

  it('is that nobody knows, without a `value`', () => {
    expect(doneOf(having({ max: '5' }))).toBeUndefined();
  });

  it('is where a meter stands between its ends', () => {
    expect(partOf(meterOf(having({ value: '15', min: '10', max: '20' })))).toBe(0.5);
    expect(partOf(meterOf(having({ value: '3', min: '10', max: '10' })))).toBe(0);
    expect(meterOf(having({ value: '3', max: '10', low: '-1', high: '50' }))).toEqual({ min: 0, max: 10, value: 3, low: 0, high: 10, optimum: 5 });
  });

  it('is how good that is, by the part of the meter that is best', () => {
    const verdict = (value: number, optimum: number) => verdictOf(meterOf(having({ value: `${value}`, max: '10', low: '3', high: '7', optimum: `${optimum}` })));
    expect([2, 5, 9].map((value) => verdict(value, 0))).toEqual(['good', 'fair', 'poor']);
    expect([2, 5, 9].map((value) => verdict(value, 10))).toEqual(['poor', 'fair', 'good']);
    expect([2, 5, 9].map((value) => verdict(value, 5))).toEqual(['fair', 'good', 'fair']);
  });
});

interface Shown extends FakeElement { classes?: string; readonly children: Shown[]; heard?: Record<string, unknown> }

describe('the bar on the page', () => {
  beforeEach(() => {
    startPage();
    stubGlobal('__SetClasses', (element: Shown, classes: string) => { element.classes = classes; });
    stubGlobal('__SetAttribute', (element: Shown, name: string, value: unknown) => { (element.heard ??= {})[name] = value; });
  });
  afterEach(endPage);

  /** A `<progress>` or `<meter>` on the page, its element, and the part of it that is full. */
  function shown(tag: string, attributes: Readonly<Record<string, string>>) {
    const node = html(tag, attributes, styled(''));
    flushPage();
    const element = node.element as unknown as Shown;
    const looks = () => {
      flushPage();
      const full = element.children[0]!.children[0]!;
      return [full.classes, full.styles];
    };
    return { node: node as unknown as Record<string, number> & Node, element, looks };
  }

  it('is as full as its value says, and changes with it', () => {
    const { node, element, looks } = shown('progress', { value: '20', max: '80' });
    expect(looks()).toEqual(['aw-bar-fill', 'width: 25%;']);
    expect(element.heard).toMatchObject({ 'accessibility-role-description': 'progressbar', 'accessibility-value': '25%' });
    expect([node.value, node.max, node.position]).toEqual([20, 80, 0.25]);

    node.value = 40;
    expect(looks()).toEqual(['aw-bar-fill', 'width: 50%;']);
    expect(node.getAttribute('value')).toBe('40');
  });

  it('moves while nobody knows, and stops once somebody does', () => {
    const { node, looks } = shown('progress', {});
    expect(looks()).toEqual(['aw-bar-fill aw-bar-waits', '']);
    expect([node.value, node.position]).toEqual([0, -1]);

    node.setAttribute('value', '1');
    expect(looks()).toEqual(['aw-bar-fill', 'width: 100%;']);
    node.removeAttribute('value');
    expect(looks()).toEqual(['aw-bar-fill aw-bar-waits', '']);
  });

  it('has the color of its verdict, for a meter', () => {
    const { node, looks } = shown('meter', { value: '0.9', low: '0.5', high: '0.8', optimum: '0' });
    expect(looks()).toEqual(['aw-bar-fill aw-bar-poor', 'width: 90%;']);
    node.value = 0.1;
    expect(looks()).toEqual(['aw-bar-fill aw-bar-good', 'width: 10%;']);
    expect([node.min, node.high]).toEqual([0, 0.8]);
  });

  it('leaves the `value` of any other element as it was', () => {
    const page = styled('');
    const field = html('input', {}, page) as unknown as Record<string, unknown>;
    flushPage();
    field.value = 'Ama';
    expect([field.value, field.position]).toEqual(['Ama', undefined]);
  });
});

describe('an app\'s own look for it', () => {
  const native = (css: string) => notesOf(css).lynx;

  it('is one for the boxes that the bar is made of', () => {
    expect(native('.sent::-webkit-progress-bar { height: 4px }')).toBe('.sent .aw-bar{height:4px}');
    expect(native('.sent::-webkit-progress-value { color: red }')).toBe('.sent .aw-bar-fill{color:red}');
    expect(native('.sent::-moz-progress-bar { color: red }')).toBe('.sent .aw-bar-fill{color:red}');
    expect(native('.disk::-webkit-meter-even-less-good-value { color: red }')).toBe('.disk .aw-bar-fill.aw-bar-poor{color:red}');
  });
});
