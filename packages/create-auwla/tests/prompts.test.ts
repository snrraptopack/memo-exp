import { describe, expect, it } from 'bun:test';
import { drawAnswer, drawMenu, move } from '../src/prompts';

// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');

describe('menu keys', () => {
  it('moves with the arrows, j and k, and Tab, wrapping at both ends', () => {
    expect(move(0, 3, { name: 'down' })).toBe(1);
    expect(move(2, 3, { name: 'down' })).toBe(0);
    expect(move(0, 3, { name: 'up' })).toBe(2);
    expect(move(1, 3, { name: 'k' })).toBe(0);
    expect(move(1, 3, { name: 'j' })).toBe(2);
    expect(move(1, 3, { name: 'tab' })).toBe(2);
  });

  it('chooses with Enter, cancels with Ctrl+C or Escape, and ignores other keys', () => {
    expect(move(1, 3, { name: 'return' })).toBe('choose');
    expect(move(1, 3, { name: 'c', ctrl: true })).toBe('cancel');
    expect(move(1, 3, { name: 'escape' })).toBe('cancel');
    expect(move(1, 3, { name: 'c' })).toBeUndefined();
    expect(move(1, 3, {})).toBeUndefined();
  });
});

describe('menu drawing', () => {
  const options = [
    { value: 'fullstack', label: 'Full-stack', hint: 'server rendering' },
    { value: 'browser', label: 'Browser only' },
  ];

  it('shows the question, then each option with the current one marked', () => {
    expect(drawMenu('What kind of app?', options, 1).map(plain)).toEqual([
      '? What kind of app? (↑/↓, Enter)',
      '  Full-stack — server rendering',
      '❯ Browser only',
    ]);
  });

  it('fits the terminal height and keeps the selection visible as the list scrolls', () => {
    const packages = ['adapters', 'compiler', 'data', 'router', 'runtime', 'vite']
      .map(label => ({ value: label, label, hint: '0.1.3' }));
    const terminal = { rows: 4, columns: 80 };

    expect(drawMenu('Choose a package', packages, 0, terminal).map(plain)).toEqual([
      '? Choose a package (1/6) (↑/↓, Enter)',
      '❯ adapters — 0.1.3',
      '  compiler — 0.1.3',
      '  data — 0.1.3',
    ]);
    expect(drawMenu('Choose a package', packages, 5, terminal).map(plain)).toEqual([
      '? Choose a package (6/6) (↑/↓, Enter)',
      '  router — 0.1.3',
      '  runtime — 0.1.3',
      '❯ vite — 0.1.3',
    ]);
  });

  it('keeps narrow menu lines from wrapping', () => {
    const lines = drawMenu('What kind of app?', options, 0, { rows: 4, columns: 15 }).map(plain);
    expect(lines).toHaveLength(3);
    expect(lines.every(line => line.length < 15)).toBe(true);
    expect(lines[1]).toBe('❯ Full-stack …');
  });

  it('leaves one line with the answer', () => {
    expect(plain(drawAnswer('What kind of app?', 'Full-stack'))).toBe('✔ What kind of app? Full-stack');
  });
});
