// The reader's preferences for this browser. They're saved in localStorage and applied to the
// document by module effects, so any screen can change them.

import { syncSystemBars } from './system-bars';

export type Theme = 'system' | 'light' | 'dark';

export const WALLPAPERS = {
  dots: 'Dots',
  plain: 'Plain',
  waves: 'Waves',
  grid: 'Grid',
} as const;

export type Wallpaper = keyof typeof WALLPAPERS;

export const settings = {
  theme: 'system' as Theme,
  wallpaper: 'dots' as Wallpaper,
  enterToSend: true,
  sounds: true,
  notifications: false,
  textSize: 15,
};

const STORAGE_KEY = 'kasa.settings';
let loaded = false;

$effect(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<typeof settings>;
    if (saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'system') settings.theme = saved.theme;
    if (typeof saved.wallpaper === 'string' && saved.wallpaper in WALLPAPERS) settings.wallpaper = saved.wallpaper;
    if (typeof saved.enterToSend === 'boolean') settings.enterToSend = saved.enterToSend;
    if (typeof saved.sounds === 'boolean') settings.sounds = saved.sounds;
    if (typeof saved.notifications === 'boolean') settings.notifications = saved.notifications;
    if (typeof saved.textSize === 'number') settings.textSize = Math.min(19, Math.max(13, saved.textSize));
  } catch {
    // Storage can be unavailable (private windows); the defaults still work.
  }
  loaded = true;
});

$effect(() => {
  const snapshot = JSON.stringify(settings);
  if (!loaded) return;
  try {
    localStorage.setItem(STORAGE_KEY, snapshot);
  } catch {
    // Not saved, but still applied to this page.
  }
});

$effect(() => {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.wallpaper = settings.wallpaper;
  root.style.setProperty('--text-size', `${settings.textSize}px`);
  // The phone's status bar and the browser's top bar follow the theme.
  syncSystemBars();
});
