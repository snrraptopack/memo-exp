import { drawBrowser } from './browser';
import { clamp, prefersCalm, type FilmData } from './data';
import devices from './devices.json';

/**
 * The fast film: a line of settings, then a command and a device on each beat, and at the end all of
 * them together. Like the first film it is drawn from the time alone.
 */

export interface CutsPlayer {
  play(): void;
  pause(): void;
  seek(time: number): void;
  close(): void;
}

type DeviceId = keyof typeof devices;

/** Where an element stands: to the side, down, turned, and its size. */
type Stand = [x: number, y: number, turn: number, size: number];

/** One thing in the last shot. `page` is a page of the recorded browser; the devices need `items` only. */
interface Showing {
  items: number;
  page: number;
  since: number;
}

interface Thing {
  element: HTMLElement;
  width: number;
  height: number;
  show(now: Showing): void;
}

interface Scene {
  color: string;
  seconds: number;
  element: HTMLElement;
  render(t: number): void;
}

const YELLOW = '#ffd02e';
const BLUE = '#62b6ff';
const PINK = '#ff9ec4';
const GREEN = '#36d27f';
const INK = '#14151a';
const MARK = '#8ff0bd';

const PICTURES = import.meta.glob<string>('./pictures/*.webp', { eager: true, query: '?url', import: 'default' });

// In the last shot an item is typed in the browser, and everything has it in the same instant.
const FIRST_ITEM = 1.15;
const TYPING = .62;
const REST = .78;

const NOTHING_NEW: Showing = { items: 0, page: 0, since: 9 };

function settle(k: number): number {
  return 1 - (1 - clamp(k)) ** 4;
}

/** Comes in far too large, passes its size a little, and settles. */
function slam(t: number): number {
  const k = Math.min(1, t / .34);
  return 1 + 1.5 * (1 - k) ** 3 * Math.cos(k * 5.2);
}

function element(className: string, html = ''): HTMLElement {
  const made = document.createElement('div');
  made.className = className;
  made.innerHTML = html;
  return made;
}

/** A device with pictures of the real app in it, `height` pixels tall. */
function makeDevice(id: DeviceId, height: number): Thing {
  const device = devices[id];
  const width = device.w / device.h * height;
  const round = device.round * height;
  const edge = device.edge * height;
  const deep = device.deep * height;
  const [itemLeft, itemTop, itemWidth, itemHeight] = device.item as [number, number, number, number];
  const [front, side, back] = device.rim as [string, string, string];

  const layers = Array.from({ length: 7 }, (_, i) => {
    const color = i === 0 ? front : i === 6 ? back : side;
    return `<i style="margin:${-edge}px;border-radius:${round + edge}px;background:${color};transform:translateZ(${-1 - i * deep / 6}px)"></i>`;
  }).join('');
  const pictures = [1, 2, 3, 4].map((n) => `<img src="${PICTURES[`./pictures/${id}-${n}.webp`]}" alt="">`).join('');
  const island = id === 'ios' ? '<span class="island"></span>' : '';
  const mark = `<span class="mark" style="left:${itemLeft * 100}%;width:${itemWidth * 100}%;height:${itemHeight * 100}%;background:${MARK}"></span>`;

  const made = element('thing', `${layers}<div class="screen" style="border-radius:${round}px;font-size:${height / 40}px">${pictures}${island}${mark}</div>`);
  made.style.cssText = `width:${width}px;height:${height}px;margin:${-height / 2}px 0 0 ${-width / 2}px`;
  const images = [...made.querySelectorAll('img')];
  const marked = made.querySelector<HTMLElement>('.mark')!;

  return {
    element: made,
    width,
    height,
    show({ items, since }) {
      for (const [index, image] of images.entries()) {
        image.style.visibility = index === items ? 'inherit' : 'hidden';
      }
      marked.style.top = `${(itemTop + (items - 1) * device.step) * 100}%`;
      marked.style.opacity = items ? '1' : '0';
      marked.style.transform = `scale(${1 + .22 * (1 - settle(since / .3))})`;
    },
  };
}

/** The browser, with the pages it showed when the app was recorded. */
function makeBrowser(data: FilmData, height: number): Thing {
  const zoom = height / 640;
  const width = 620 * zoom;
  const layers = [1, 2, 3, 4].map((i) => (
    `<i style="border-radius:${12 * zoom}px;background:${i < 2 ? '#fff' : '#b9c0ca'};transform:translateZ(${-i * 5}px)"></i>`
  )).join('');
  const made = element('thing', `${layers}<div class="face browser" style="zoom:${zoom}"></div>`);
  made.style.cssText = `width:${width}px;height:${height}px;margin:${-height / 2}px 0 0 ${-width / 2}px`;

  const { page, pointer } = drawBrowser(made.querySelector<HTMLElement>('.face')!, data.css);
  pointer.remove();
  page.style.width = '620px';
  page.style.height = '556px';
  page.style.setProperty('--light', MARK);
  let shown = -1;

  return {
    element: made,
    width,
    height,
    show({ items, page: number, since }) {
      if (number !== shown) {
        page.innerHTML = data.pages[number]!;
        shown = number;
      }
      const newest = items ? page.querySelectorAll('li')[1 + items] : undefined;
      newest?.style.setProperty('--on', '100%');
      newest?.style.setProperty('transform', `scale(${1 + .08 * (1 - settle(since / .3))})`);
      page.querySelector('input')!.className = items < 3 ? 'focus' : '';
    },
  };
}

/** One line that is typed, such as a command. */
function typedScene(text: string, rest: string, options: { color: string; background?: string; ink?: string; seconds?: number }): Scene {
  const { color, background = INK, ink = '#fff', seconds = .95 } = options;
  const made = element('typed', `<span style="color:${ink}">${text}<b style="color:${color}"></b><u style="background:${color}"></u></span>`);
  const typed = made.querySelector('b')!;
  return {
    color: background,
    seconds,
    element: made,
    render(t) {
      const letters = Math.floor(t / (seconds * .62) * rest.length + .001);
      typed.textContent = rest.slice(0, letters);
      made.style.transform = `scale(${1 + .12 * (1 - settle(t / .25))})`;
    },
  };
}

/** Two looks at a device, one per beat: the whole of it, then close on its list from the other side. */
function deviceScene(id: DeviceId, word: string, color: string, size: number, width: number, height: number): Scene {
  const tall = width < height * .95;
  const wordSize = Math.min(width * (id === 'desktop' ? .225 : .245), height * .62);
  const made = element('', `<div class="big${tall ? ' high' : ''}" style="font-size:${wordSize}px">${word}</div><div class="set"><div></div></div>`);
  const big = made.querySelector<HTMLElement>('.big')!;
  const room = made.querySelector<HTMLElement>('.set > div')!;

  const device = devices[id];
  const whole = Math.min(height * size * (tall ? .8 : 1), width * .8 * device.h / device.w);
  const far = makeDevice(id, whole);
  const near = makeDevice(id, whole * 1.75);
  const low = tall ? height * .1 : 0;
  far.show(NOTHING_NEW);
  near.show(NOTHING_NEW);
  room.append(far.element, near.element);

  return {
    color,
    seconds: 1.75,
    element: made,
    render(t) {
      const close = t > .95;
      const since = close ? t - .95 : t;
      const side = close ? -1 : 1;
      const shake = Math.sin(since * 90) * 9 * Math.max(0, 1 - since / .3);
      const zoom = close ? 1 + .12 * (1 - settle(since / .3)) : slam(since);
      const down = (close ? whole * .36 : -shake * .5) + low;
      far.element.style.visibility = close ? 'hidden' : 'inherit';
      near.element.style.visibility = close ? 'inherit' : 'hidden';
      room.style.transform =
        `translate(${shake}px,${down}px) scale3d(${zoom},${zoom},${zoom}) ` +
        `rotateX(${close ? 4 : 5}deg) rotateY(${side * (-15 - 30 * (1 - settle(since / .5)))}deg) rotateZ(${side * 3}deg)`;
      big.style.transform = `scale(${1 + .25 * (1 - settle(since / .3)) + (close ? .9 : 0)})`;
    },
  };
}

/** Everything together: what is typed in the browser is everywhere at once. */
function everywhereScene(data: FilmData, width: number, height: number): Scene {
  const tall = width < height * .95;
  const wordSize = tall ? width * .125 : Math.min(width * .067, height * .15);
  const made = element('', `<div class="everywhere" style="font-size:${wordSize}px">Reactivity spans everywhere.</div><div class="set"><div></div></div>`);
  const words = made.querySelector<HTMLElement>('.everywhere')!;
  const room = made.querySelector<HTMLElement>('.set > div')!;
  const make = (size: number) => [
    makeDevice('android', size),
    makeBrowser(data, size * .82),
    makeDevice('desktop', size * .82),
    makeDevice('ios', size),
  ];

  let things: Thing[];
  let stands: Stand[];
  if (tall) {
    things = make(height * .37);
    const size = Math.min(1, width * .47 / things[1]!.width);
    stands = [
      [-width * .24, height * .235, 10, 1],
      [-width * .245, -height * .125, 8, size],
      [width * .245, -height * .125, -8, size],
      [width * .24, height * .235, -10, 1],
    ];
  } else {
    const gap = width * .022;
    const across = (row: Thing[]) => row.reduce((sum, thing) => sum + thing.width, gap * 3);
    const wanted = height * .68;
    things = make(wanted * Math.min(1, width * .9 / across(make(wanted))));
    let left = -across(things) / 2;
    stands = things.map((thing, index) => {
      const stand: Stand = [left + thing.width / 2, height * .1, [11, 4, -4, -11][index]!, 1];
      left += thing.width + gap;
      return stand;
    });
  }
  room.append(...things.map((thing) => thing.element));
  room.style.transform = 'rotateX(3deg)';

  function showing(t: number): Showing {
    const since = prefersCalm() ? Infinity : t - FIRST_ITEM;
    if (since < 0) {
      return { items: 0, page: data.first, since: 9 };
    }
    const index = Math.min(data.again.length - 1, Math.floor(since / (TYPING + REST)));
    const pages = data.again[index]!;
    const into = since - index * (TYPING + REST);
    if (into < TYPING) {
      const letter = Math.floor(into / TYPING * (pages.length - 1));
      return { items: index, page: pages[Math.min(pages.length - 2, letter)]!, since: 9 };
    }
    return { items: index + 1, page: pages.at(-1)!, since: into - TYPING };
  }

  return {
    color: YELLOW,
    seconds: 7.6,
    element: made,
    render(t) {
      const now = showing(t);
      const bump = 1 + .045 * Math.max(0, 1 - now.since / .3);
      const arrived = (index: number) => prefersCalm() ? 1 : settle((t - index * .1) / .45);
      for (const [index, thing] of things.entries()) {
        const [x, y, turn, size] = stands[index]!;
        const left = 1 - arrived(index);
        thing.element.style.transform =
          `translate3d(${x * (1 + left * 2)}px,${y + left * height * .5}px,0) ` +
          `rotateY(${turn + left * 60 * (index - 1.5)}deg) scale(${size * bump})`;
        thing.show(now);
      }
      words.style.transform = `translateY(${(1 - arrived(0)) * -120}%)`;
    },
  };
}

export function openCuts(root: HTMLElement, data: FilmData): CutsPlayer {
  let scenes: Scene[] = [];
  let length = 0;
  let width = root.clientWidth;
  let height = root.clientHeight;

  function build() {
    const command = (platform: string, color: string) => typedScene('npx auwla ', platform, { color });
    scenes = [
      typedScene('universal: ', 'true', { color: INK, ink: INK, background: YELLOW, seconds: 1.5 }),
      command('android', GREEN),
      deviceScene('android', 'Android', GREEN, .86, width, height),
      command('ios', PINK),
      deviceScene('ios', 'iPhone', PINK, .86, width, height),
      command('desktop', BLUE),
      deviceScene('desktop', 'Desktop', BLUE, .66, width, height),
      everywhereScene(data, width, height),
    ];
    length = scenes.reduce((sum, scene) => sum + scene.seconds, 0);
    root.replaceChildren(...scenes.map((scene) => scene.element));
  }

  function render() {
    let begins = 0;
    for (const scene of scenes) {
      const now = time >= begins && time < begins + scene.seconds;
      scene.element.style.visibility = now ? 'visible' : 'hidden';
      if (now) {
        root.style.background = scene.color;
        scene.render(time - begins);
      }
      begins += scene.seconds;
    }
  }

  let time = 0;
  let playing = false;
  let seen = false;
  let last = 0;
  let request = 0;

  function frame(now: number) {
    const passed = Math.min(.1, (now - last) / 1000);
    last = now;
    if (playing && seen) {
      time = (time + passed) % length;
      render();
    }
    request = requestAnimationFrame(frame);
  }

  // It begins at its start each time it comes on screen.
  const visible = new IntersectionObserver(([entry]) => {
    if (entry!.isIntersecting && !seen && playing) {
      time = 0;
    }
    seen = entry!.isIntersecting;
  }, { threshold: .35 });
  visible.observe(root);

  const resized = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = root;
    // The first call comes at once, with the size the film was just built for.
    if (clientWidth && clientHeight && (clientWidth !== width || clientHeight !== height)) {
      width = clientWidth;
      height = clientHeight;
      build();
      render();
    }
  });
  build();
  if (prefersCalm()) {
    time = length - 1;
  }
  render();
  resized.observe(root);
  request = requestAnimationFrame((now) => {
    last = now;
    frame(now);
  });

  return {
    play() {
      playing = true;
    },
    pause() {
      playing = false;
    },
    seek(to) {
      time = to;
      render();
    },
    close() {
      cancelAnimationFrame(request);
      visible.disconnect();
      resized.disconnect();
      root.replaceChildren();
    },
  };
}
