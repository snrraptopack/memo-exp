/** What the desktop's window knows of its PC (`desktop/device.js`). In JavaScript, as that is. */
import { expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { DARK_SETTINGS, followDevice } from '../desktop/device.js';

it('reads the look of the PC from what each system answers', () => {
  const { win32, darwin, linux } = DARK_SETTINGS;
  const windows = (value) => `\r\nHKEY_CURRENT_USER\\Software\\…\\Personalize\r\n    AppsUseLightTheme    REG_DWORD    ${value}\r\n\r\n`;
  expect([windows('0x0'), windows('0x1'), ''].map(win32.isSet)).toEqual([true, false, false]);
  expect(['Dark\n', 'Light\n'].map(darwin.isSet)).toEqual([true, false]);
  expect(["'prefer-dark'\n", "'default'\n"].map(linux.isSet)).toEqual([true, false]);
});

it('has the state ready for the first page, and tells of what changes after', async () => {
  const window = new EventEmitter();
  const told = [];
  const device = followDevice(window, (state) => told.push(state.visible));
  await device.ready;
  expect(typeof device.now().dark).toBe('boolean');
  told.length = 0;
  window.emit('minimize');
  expect(device.now().visible).toBe(false);
  expect(told).toEqual([false]);
  window.emit('closed');
});
