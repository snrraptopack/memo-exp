/** What the desktop's window knows of its PC (`desktop/device.js`). In JavaScript, as that is. */
import { expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { methods as windowMethods } from '../apis/window/desktop.js';
import { DARK_SETTINGS, followDevice } from '../desktop/device.js';

it('reads the look of the PC from what each system answers', () => {
  const { win32, darwin, linux } = DARK_SETTINGS;
  const windows = (value) => `\r\nHKEY_CURRENT_USER\\Software\\…\\Personalize\r\n    AppsUseLightTheme    REG_DWORD    ${value}\r\n\r\n`;
  expect([windows('0x0'), windows('0x1'), ''].map(win32.isSet)).toEqual([true, false, false]);
  expect(['Dark\n', 'Light\n'].map(darwin.isSet)).toEqual([true, false]);
  expect(["'prefer-dark'\n", "'default'\n"].map(linux.isSet)).toEqual([true, false]);
});

/** A window that is as large as `state` says. */
class PlayedWindow extends EventEmitter {
  state = 'normal';
  isMinimized = () => this.state === 'minimized';
  isMaximized = () => this.state === 'maximized';
  isFullScreen = () => this.state === 'fullscreen';
  minimize = () => this.turn('minimized');
  restore = () => this.turn('normal');
  // As Lynxtron does with a window without a frame.
  unmaximize = () => {};
  setFullScreen = (on) => this.turn(on ? 'fullscreen' : 'normal');

  turn(state) {
    this.state = state;
    this.emit('resize');
  }
}

it('says how the window is, for a page that draws its title bar, and gives a large one its old size back', async () => {
  const window = new PlayedWindow();
  const told = [];
  const device = followDevice(window, ({ displayState }) => told.push(displayState), 'borderless');
  await device.ready;
  expect(device.now()).toMatchObject({ displayMode: 'borderless', displayState: 'normal' });
  told.length = 0;
  window.turn('maximized');
  windowMethods.restore(null, window);
  window.turn('fullscreen');
  windowMethods.restore(null, window);
  windowMethods.minimize(null, window);
  expect(told).toEqual(['maximized', 'normal', 'fullscreen', 'normal', 'minimized']);
  window.emit('closed');
});

it('has the state ready for the first page, and tells of what changes after', async () => {
  const window = new PlayedWindow();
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
