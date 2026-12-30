// The colour of the phone's status bar and the browser's top bar: the web's version of
// Flutter's SystemUiOverlayStyle. Browsers take it from <meta name="theme-color">, so this keeps
// that tag the colour of the app's top bar (--surface) in light and dark, and lets full-screen
// views (photos, statuses, calls) paint it their own colour while they're open.

/**
 * Colours asked for by screens and full-screen views; the newest wins. A name like
 * `--surface-2` is a theme colour, looked up each time so it follows light and dark.
 */
const held: { colour: string }[] = [];

function resolve(colour: string) {
  return colour.startsWith('--') ? getComputedStyle(document.documentElement).getPropertyValue(colour).trim() : colour;
}

/** Sets every theme-color tag (index.html has one per colour scheme for the first paint). */
export function syncSystemBars() {
  if (typeof document === 'undefined') return;
  const colour = resolve(held.at(-1)?.colour ?? '--surface');
  if (colour === '') return;
  let tags = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  if (tags.length === 0) {
    const tag = document.createElement('meta');
    tag.name = 'theme-color';
    document.head.appendChild(tag);
    tags = [tag];
  }
  for (const tag of tags) tag.content = colour;
}

/** Paints the bars `colour` (a CSS colour, or a theme colour like `--surface-2`) until the returned function is called. */
export function holdSystemBars(colour: string) {
  const entry = { colour };
  held.push(entry);
  syncSystemBars();
  return () => {
    const index = held.indexOf(entry);
    if (index !== -1) held.splice(index, 1);
    syncSystemBars();
  };
}

// With the theme on "System", the colours change when the phone switches between light and dark.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncSystemBars);
}

/** The first colour in a CSS background such as a gradient, for the top edge of a full-screen view. */
export function topColour(background: string, fallback = '#000000') {
  return /#[0-9a-f]{3,8}\b/i.exec(background)?.[0] ?? fallback;
}
