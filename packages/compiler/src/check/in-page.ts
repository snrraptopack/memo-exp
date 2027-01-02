/**
 * What the check runs inside the page. Both functions are sent to the browser as text, so each holds everything it uses:
 * nothing outside of them exists there.
 */

/** A piece of the page that moved by itself. */
export interface Shift {
  readonly at: number;
  /** Chrome's layout shift: the share of the screen that moved, times how far. */
  readonly value: number;
  /** What moved, the largest first, and where from and to. */
  readonly parts: readonly { readonly name: string; readonly from: string; readonly to: string }[];
}

export interface PageFacts {
  /** The address after every redirect, without the origin. */
  readonly path: string;
  readonly firstPaint: number | null;
  readonly largest: { readonly at: number; readonly name: string; readonly picture: string | null; readonly lazy: boolean } | null;
  readonly shifts: readonly Shift[];
  /** When fonts arrived. Texts that were shown in another font until then can take another room. */
  readonly fonts: readonly { readonly at: number; readonly families: readonly string[] }[];
  /** Each piece of work that held the page for more than 50 ms. */
  readonly longTasks: readonly { readonly at: number; readonly ms: number }[];
  /** What the server had sent, and the program threw away and built again the same. */
  readonly rebuilt: readonly { readonly name: string; readonly elements: number }[];
  readonly pictures: readonly {
    readonly name: string; readonly source: string;
    /** Its room is known before it arrives, by its attributes or its style. */
    readonly hasSize: boolean;
    /** The picture's own width, and the width it is shown at, both in the screen's real pixels. */
    readonly width: number; readonly shown: number;
  }[];
  readonly language: string;
  readonly title: string;
  readonly description: string;
  readonly hasViewport: boolean;
  readonly headings: number;
  /** Colors of texts that stand out too little from what is behind them: the contrast, what it must be, and how many parts have it. */
  readonly faint: readonly {
    /** The first part that has them. */
    readonly name: string; readonly count: number; readonly colors: string; readonly contrast: number; readonly needed: number;
  }[];
  /** Where the page links to, in the app itself. */
  readonly links: readonly string[];
}

/** Starts before the page does, and takes notes until `readPage`. */
export function watchPage(): void {
  // Only the page itself, not what it frames.
  if (window.top !== window) return;

  const notes = {
    shifts: [] as unknown[],
    fonts: [] as { at: number; families: string[] }[],
    longTasks: [] as { at: number; ms: number }[],
    largest: null as { at: number; element: Element | null; url: string } | null,
    rebuilt: [] as { name: string; elements: number }[],
  };
  (window as any).__auwlaCheck = notes;

  const nameOf = (node: Node | null): string => {
    const element = node === null || node.nodeType === 1 ? node as Element | null : node.parentElement;
    if (element === null) return 'a part that is gone';
    const id = element.id === '' ? '' : ` id="${element.id}"`;
    const classes = (element.getAttribute('class') ?? '').trim().split(/\s+/).slice(0, 2).join(' ');
    const source = element.localName === 'img' ? ` src="${(element.getAttribute('src') ?? '').slice(0, 60)}"` : '';
    const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
    const shown = text === '' ? '' : ` "${text.length > 40 ? `${text.slice(0, 39)}…` : text}"`;
    return `<${element.localName}${id}${classes === '' ? '' : ` class="${classes}"`}${source}>${shown}`;
  };
  (window as any).__auwlaName = nameOf;

  const observe = (type: string, take: (entry: any) => void) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(take)).observe({ type, buffered: true });
    } catch {
      // A browser that does not measure it.
    }
  };
  const place = (box: DOMRectReadOnly) => `${Math.round(box.left)},${Math.round(box.top)} (${Math.round(box.width)} × ${Math.round(box.height)})`;
  const area = (box: DOMRectReadOnly) => box.width * box.height;

  observe('layout-shift', (entry) => {
    // `hadRecentInput` says nothing here: nobody touches the page, and Chrome sets it for a while after the screen got a
    // phone's size, which is when a page starts.
    const sources = [...entry.sources].sort((one, other) => area(other.currentRect) - area(one.currentRect));
    notes.shifts.push({
      at: entry.startTime,
      value: entry.value,
      parts: sources.map((source) => ({ name: nameOf(source.node), from: place(source.previousRect), to: place(source.currentRect) })),
    });
  });
  observe('longtask', (entry) => notes.longTasks.push({ at: entry.startTime, ms: entry.duration }));
  observe('largest-contentful-paint', (entry) => {
    notes.largest = { at: entry.startTime, element: entry.element ?? null, url: entry.url ?? '' };
  });

  document.fonts.addEventListener('loadingdone', ({ fontfaces }) => {
    const families = fontfaces.map(({ family }) => family.replace(/["']/g, ''));
    if (families.length > 0) notes.fonts.push({ at: performance.now(), families: [...new Set(families)] });
  });

  // What the server sent: all that is there before the page's program runs.
  const sent = new WeakSet<Node>();
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    for (const element of document.body?.querySelectorAll('*') ?? []) sent.add(element);

    // Taken out, and in the same moment an equal one put in: built again. What a page changes later is its own affair.
    new MutationObserver((records) => {
      for (const { target, removedNodes } of records) {
        for (const node of removedNodes) {
          if (!sent.has(node) || node.isConnected || notes.rebuilt.length >= 100) continue;
          const old = node as Element;
          const again = [...target.childNodes].some((other) => other.nodeType === 1 && !sent.has(other)
            && (other as Element).localName === old.localName && other.textContent === old.textContent);
          if (again) notes.rebuilt.push({ name: nameOf(old), elements: old.querySelectorAll('*').length + 1 });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

/** Reads the finished page. */
export function readPage(): PageFacts {
  const notes = (window as any).__auwlaCheck;
  const nameOf = (window as any).__auwlaName as (node: Node | null) => string;

  const shown = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true } as object);

  const hasSize = (image: HTMLImageElement): boolean => {
    // The browser makes an `aspect-ratio` of the attributes `width` and `height` too.
    if (/\d/.test(getComputedStyle(image).aspectRatio)) return true;
    const styles = image.computedStyleMap();
    return ['width', 'height'].every((side) => String(styles.get(side)) !== 'auto');
  };
  const pictures = [...document.images].filter((image) => image.currentSrc !== '' && image.naturalWidth > 0 && shown(image)).map((image) => ({
    name: nameOf(image),
    source: image.currentSrc,
    hasSize: hasSize(image),
    width: image.naturalWidth,
    shown: Math.round(image.getBoundingClientRect().width * devicePixelRatio),
  }));

  // A canvas knows every way to write a color.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const colors = new Map<string, number[]>();
  const colorOf = (written: string): number[] => {
    let color = colors.get(written);
    if (color === undefined) {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = written;
      pen.fillRect(0, 0, 1, 1);
      color = [...pen.getImageData(0, 0, 1, 1).data];
      colors.set(written, color);
    }
    return color;
  };
  const over = (front: number[], back: number[]): number[] => {
    const alpha = front[3]! / 255;
    return [0, 1, 2].map((index) => front[index]! * alpha + back[index]! * (1 - alpha)).concat(255);
  };
  const light = (color: number[]): number => {
    const [red, green, blue] = color.slice(0, 3).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };

  /** What is painted behind an element's text. `null` where it is no plain color, or may be another part's. */
  const behind = (element: Element): number[] | null => {
    const layers: number[][] = [];
    for (let at: Element | null = element; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.backgroundImage !== 'none' || Number(style.opacity) < 1 || style.mixBlendMode !== 'normal' || style.filter !== 'none') return null;
      const color = colorOf(style.backgroundColor);
      if (color[3]! > 0) layers.push(color);
      if (color[3] === 255) break;
      if (style.position === 'absolute' || style.position === 'fixed' || style.position === 'sticky') return null;
    }
    const base = layers.at(-1)?.[3] === 255 ? layers.pop()! : colorOf(getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'Canvas' : 'white');
    return layers.reduceRight((back, front) => over(front, back), base);
  };

  const hex = (color: number[]): string => `#${color.slice(0, 3).map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

  // One color on one other is one thing to change, however often a page has it.
  const faint = new Map<string, { name: string; count: number; colors: string; contrast: number; needed: number }>();
  for (const element of document.body?.querySelectorAll('*') ?? []) {
    const hasText = [...element.childNodes].some((node) => node.nodeType === 3 && /\S/.test((node as Text).data));
    if (!hasText || element.closest('[aria-hidden="true"], :disabled, svg') !== null || !shown(element)) continue;
    const back = behind(element);
    if (back === null) continue;
    const style = getComputedStyle(element);
    const text = colorOf(style.color);
    // Painted by something else, such as a gradient cut to the letters.
    if (text[3] === 0) continue;
    const front = over(text, back);
    const [one, other] = [light(front), light(back)];
    const contrast = (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
    const size = parseFloat(style.fontSize);
    const isLarge = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const needed = isLarge ? 3 : 4.5;
    if (contrast >= needed) continue;
    const pair = `${hex(front)} on ${hex(back)}`;
    const known = faint.get(pair);
    if (known === undefined) faint.set(pair, { name: nameOf(element), count: 1, colors: pair, contrast: Math.floor(contrast * 10) / 10, needed });
    else known.count++;
  }

  const links = new Set<string>();
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && !link.hasAttribute('download')) links.add(url.pathname + url.search);
  }

  const largest = notes.largest;
  const described = document.querySelector('meta[name="description" i]')?.getAttribute('content') ?? '';
  return {
    path: location.pathname + location.search,
    firstPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
    largest: largest === null ? null : {
      at: largest.at,
      name: nameOf(largest.element),
      picture: largest.url === '' ? null : largest.url,
      lazy: largest.element?.getAttribute('loading') === 'lazy',
    },
    shifts: notes.shifts,
    fonts: notes.fonts,
    longTasks: notes.longTasks,
    rebuilt: notes.rebuilt,
    pictures,
    language: document.documentElement.lang,
    title: document.title,
    description: described,
    hasViewport: document.querySelector('meta[name="viewport" i]') !== null,
    headings: [...document.querySelectorAll('h1')].filter(shown).length,
    faint: [...faint.values()],
    links: [...links],
  };
}
