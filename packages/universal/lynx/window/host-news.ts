/**
 * What the host says of the device and the window: first as the page starts, and again whenever something changes
 * (`page.ts`). Each change becomes the web's own event for it.
 */
import { Event } from '../web-platform/events';
import { currentLanguages, deviceNow, setDevice, setWindowSize, windowSize, type DeviceState, type Size } from './device';
import { pageDocument } from './document';
import { checkMediaLists } from './match-media';
import { windowEvents } from './outside-events';

/** How things are as the page starts. Nothing has changed yet, so this sends no event. */
export function startDevice(state: Partial<DeviceState>): void {
  setDevice(state);
}

/** How things are now. Sends the web's event for each thing that has changed. */
export function updateDevice(state: Partial<DeviceState>): void {
  const before = deviceNow();
  setDevice(state);
  const now = deviceNow();

  if (now.online !== before.online) {
    windowEvents.dispatchEvent(new Event(now.online ? 'online' : 'offline'));
  }
  if (currentLanguages().join() !== before.languages.join()) {
    windowEvents.dispatchEvent(new Event('languagechange'));
  }
  if (now.dark !== before.dark || now.reducedMotion !== before.reducedMotion || now.displayState !== before.displayState) {
    checkMediaLists();
  }
  if (now.visible !== before.visible) {
    pageDocument.dispatchEvent(new Event('visibilitychange'));
  }
}

/** The page's size, or nothing as long as nobody has said it. */
export function pageSize(): Size | undefined {
  return windowSize().width === 0 ? undefined : windowSize();
}

/** The page now has this size. */
export function setPageSize(width: number, height: number): void {
  const before = windowSize();
  if (width === before.width && height === before.height) {
    return;
  }
  setWindowSize({ width, height });
  checkMediaLists();
  // The first is the size it starts with, which is no change.
  if (before.width !== 0) {
    windowEvents.dispatchEvent(new Event('resize'));
  }
}
