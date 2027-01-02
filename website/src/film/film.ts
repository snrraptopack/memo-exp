import { drawBrowser, icon, itemsOf, type BrowserWindow } from './browser';
import {
  clamp,
  lastAt,
  prefersCalm,
  type BrowserId,
  type BrowserState,
  type FilmData,
  type Shot,
  type View,
  type WindowId,
} from './data';

/**
 * Plays the film. Everything on screen follows from one number, the time, so it can be paused and
 * moved freely. The windows are ordinary elements standing in a 3D scene.
 */

export interface FilmPlayer {
  play(): void;
  pause(): void;
  /** Moves to a time, in seconds. */
  seek(time: number): void;
  /** Takes the film off the page. */
  close(): void;
}

interface Spot {
  x: number;
  y: number;
  z: number;
  /** Turned this far around, in degrees. */
  r: number;
}

const WINDOWS: readonly WindowId[] = ['ed', 'A', 'B'];
const BROWSERS: readonly BrowserId[] = ['A', 'B'];

// A browser's window in the page's own pixels, and how much larger it stands in the scene.
const BROWSER_SCALE = 1.8;
const BROWSER_WIDTH = 720;
const BROWSER_HEIGHT = 644;
const BROWSER_TURN = -30;

const SIZE: Record<WindowId, [number, number]> = {
  ed: [1600, 1000],
  A: [BROWSER_WIDTH * BROWSER_SCALE, BROWSER_HEIGHT * BROWSER_SCALE],
  B: [BROWSER_WIDTH * BROWSER_SCALE, BROWSER_HEIGHT * BROWSER_SCALE],
};

// One letter and one line of the editor.
const LETTER = 13.8;
const LINE = 32;
const LINE_START = 76;

// A new item stays marked this long, then fades.
const MARKED = 2.4;
const FADING = .7;

const ACTIVITY = [
  'M8 3h8l4 4v10H8zM4 8v13h11',
  'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12M14.500 14.500 21 21',
  'M7 5v14M7 15c0-5 10-3 10-8M7 3v2M17 5v2',
  'M7 4l12 8-12 8z',
  'M4 4h7v7H4zM4 13h7v7H4zM13 13h7v7h-7zM15 3l6 3-3 6-6-3z',
];

const FILE_KIND: Record<string, [string, string]> = {
  auwla: ['A', '#ffd02e'],
  ts: ['TS', '#3178c6'],
  css: ['#', '#519aba'],
  html: ['&lt;>', '#e37933'],
  json: ['{}', '#cbcb41'],
};

const BOX = 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9';
const SUGGESTION: Record<string, string> = {
  v: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  f: BOX,
  m: BOX,
  c: 'M5 8h6v6H5zM15 4h5v5h-5zM15 15h5v5h-5zM11 11h7',
  k: 'M4 7h16M4 12h10M4 17h13',
  p: 'M14 4a5 5 0 1 0 5.500 7L21 9l-4-.5L16 5z',
};

const SCENE = `
  <div class="world" data-part="world">
    <div class="floor" data-part="floor"></div>

    <div class="slab" data-window="ed">
      <div class="body"></div>
      <div class="face code-editor">
        <div class="title"><span class="lights"><i></i><i></i><i></i></span><span class="command">my-app</span></div>
        <div class="middle">
          <div class="activity">${ACTIVITY.map(icon).join('')}</div>
          <div class="side"><p class="side-title">Explorer</p><div data-part="tree"></div></div>
          <div class="editor" data-part="editor">
            <div class="tabs" data-part="tabs"></div>
            <div class="crumbs" data-part="crumbs"></div>
            <div class="code">
              <div class="scroll" data-part="scroll">
                <div class="selection" data-part="selection"></div>
                <div class="lines" data-part="lines"></div>
                <div class="caret" data-part="caret"></div>
                <div class="popup" data-part="popup"></div>
              </div>
            </div>
            <div class="note" data-part="note"></div>
            <div class="terminal">
              <p class="panel-tabs"><span>Problems</span><span>Output</span><b>Terminal</b></p>
              <div class="output" data-part="terminal"></div>
            </div>
          </div>
        </div>
        <div class="status">
          <span>main</span><span class="gap"></span>
          <span data-part="position">Ln 1, Col 1</span><span>Spaces: 2</span><span>UTF-8</span><span data-part="language">Auwla</span>
        </div>
      </div>
    </div>

    <div class="slab" data-window="A"><div class="body"></div><div class="face browser"></div></div>
    <div class="slab" data-window="B"><div class="body"></div><div class="face browser"></div></div>
  </div>`.replace(/>\s+</g, '><'); // the code keeps its spaces, so none may stand between its parts

/** A step of `x` and `z` in a window's own directions, as the scene sees it. */
function turned(x: number, z: number, degrees: number): [number, number] {
  const angle = degrees * Math.PI / 180;
  return [
    x * Math.cos(angle) + z * Math.sin(angle),
    -x * Math.sin(angle) + z * Math.cos(angle),
  ];
}

const EASE = {
  move: (k: number) => k < .5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2,
  drift: (k: number) => k - Math.sin(k * Math.PI * 2) / (Math.PI * 2) * .6,
};

function fileMark(file: string): string {
  const [letters, color] = FILE_KIND[file.split('.').pop()!]!;
  return `<span class="kind" style="color:${color}">${letters}</span>`;
}

/** When a page gets one more item, that item is marked for a moment, in each browser at the time it got it. */
function findNewItems(data: FilmData): void {
  for (const id of BROWSERS) {
    let had = -1;
    let born: number | null = null;
    for (const state of data.tabs[id]) {
      const items = itemsOf(data, state.h);
      if (had >= 0 && items > had) {
        born = state.t;
      } else if (items !== had) {
        born = null;
      }
      had = items;
      state.born = born;
    }
  }
}

export function openFilm(stage: HTMLElement, data: FilmData, onTime: (time: number) => void): FilmPlayer {
  const calm = prefersCalm();
  findNewItems(data);

  // Read before the scene is put in: after it, the browser would have to lay the page out at once.
  let width = stage.clientWidth;
  let height = stage.clientHeight;

  stage.innerHTML = `<style>${data.colors.map((color, i) => `.film .k${i} { color: ${color}; }`).join('')}</style>${SCENE}`;
  const part = (name: string) => stage.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
  const slab = (id: WindowId) => stage.querySelector<HTMLElement>(`[data-window="${id}"]`)!;
  const face = (id: WindowId) => slab(id).querySelector<HTMLElement>('.face')!;
  const world = part('world');

  // ---------- the set: where the windows stand ----------
  const place: Record<string, Spot> = {};
  // On a tall screen the two browsers stand above each other.
  let tall = width / height < 1.3;

  /**
   * Draws each window with the pixels it is seen with when the camera is closest to it, so that its
   * letters are sharp. The size stays as it is while the film plays: the camera moves with `transform`
   * alone, and the browser never lays the windows out again.
   */
  function drawWindows() {
    for (const id of WINDOWS) {
      const scales = data.camera
        .map((shot) => seenAs(shot.to))
        .filter((look) => look.win.includes(id))
        .map((look) => Math.min(width / look.w, height / look.h));
      const by = Math.min(2, Math.max(.25, ...scales));
      const [w, h] = SIZE[id];
      const zoom = (id === 'ed' ? 1 : BROWSER_SCALE) * by;
      const element = face(id);
      element.style.zoom = String(zoom);
      element.style.transform = `translate3d(${-w / 2 / zoom}px,${-h / 2 / zoom}px,0) scale(${1 / by})`;
    }
  }

  function thickness(id: WindowId): string {
    const [w, h] = SIZE[id];
    const [front, side, back] = id === 'ed' ? ['#77797f', '#4a4c52', '#2c2d31'] : ['#ffffff', '#c3c9d2', '#9097a3'];
    return Array.from({ length: 6 }, (_, i) => {
      const color = i === 0 ? front : i < 5 ? side : back;
      return `<i style="width:${w / 2}px;height:${h / 2}px;background:${color};transform:translate3d(${-w / 2}px,${-h / 2}px,${-1 - i * 9}px) scale(2)"></i>`;
    }).join('');
  }

  function shadow(id: WindowId): string {
    const spot = place[id]!;
    const below = (tall && id !== 'ed' ? SIZE.A[1] + 60 : 0) + 660;
    return `<i data-shadow="${id}" style="width:${SIZE[id][0] * 1.15}px;height:420px;transform:translate3d(${spot.x}px,${below}px,${spot.z}px) rotateY(${spot.r}deg) rotateX(90deg) translate(-50%,-50%)"></i>`;
  }

  function build() {
    const [ax, az] = turned(SIZE.A[0] / 2 + 40, 0, BROWSER_TURN);
    const [bx, bz] = turned(SIZE.A[0] * 1.5 + 130, 0, BROWSER_TURN);
    const first: Spot = { x: 860 + ax, y: 0, z: az, r: BROWSER_TURN };
    const second: Spot = tall
      ? { x: 860 + ax, y: SIZE.A[1] + 60, z: az, r: BROWSER_TURN }
      : { x: 860 + bx, y: 0, z: bz, r: BROWSER_TURN };
    const between: Spot = {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      z: (first.z + second.z) / 2,
      r: BROWSER_TURN,
    };
    Object.assign(place, {
      ed: { x: 0, y: 0, z: 0, r: 0 },
      A: first,
      B: second,
      AB: between,
      all: { x: tall ? 620 : 1220, y: between.y, z: 420, r: 0 },
    });

    for (const id of WINDOWS) {
      const spot = place[id]!;
      slab(id).style.transform = `translate3d(${spot.x}px,${spot.y}px,${spot.z}px) rotateY(${spot.r}deg)`;
      slab(id).querySelector('.body')!.innerHTML = thickness(id);
    }
    part('floor').innerHTML = (tall ? ['ed', 'A'] as const : WINDOWS).map(shadow).join('');
  }

  // ---------- the camera ----------
  /** A tall screen has views of its own. */
  function seenAs(view: Shot['to']): View {
    return tall ? { ...view, ...view.p } : view;
  }

  function aim(view: Shot['to']) {
    const look = seenAs(view);
    const spot = place[look.win]!;
    const [dx, dz] = turned(look.u ?? 0, 0, spot.r);
    return {
      x: spot.x + dx,
      y: spot.y + (look.v ?? 0),
      z: spot.z + dz,
      yaw: -spot.r + look.yaw,
      pitch: look.pitch,
      w: look.w,
      h: look.h,
    };
  }

  function drawCamera(t: number) {
    const shots = data.camera;
    let index = 0;
    while (index + 1 < shots.length && shots[index + 1]!.a <= t) {
      index++;
    }

    const shot = shots[index]!;
    const before = shots[index - 1];
    const k = clamp((t - shot.a) / (shot.b - shot.a));
    const eased = calm ? 1 : EASE[shot.ease](k);
    const to = aim(shot.to);
    const now = before ? aim(before.to) : { ...to };
    for (const key of Object.keys(to) as (keyof typeof to)[]) {
      now[key] += (to[key] - now[key]) * eased;
    }

    // On the way to another window the camera pulls back and rises a little.
    if (!calm && shot.ease === 'move' && before && before.to.win !== shot.to.win) {
      const lift = Math.sin(eased * Math.PI);
      now.w *= 1 + lift * .28;
      now.h *= 1 + lift * .28;
      now.pitch += lift * 3;
    }

    const perspective = Math.max(width, height) * 1.15;
    const away = perspective * Math.max(now.w / width, now.h / height);
    stage.style.perspective = `${perspective}px`;
    world.style.transform =
      `translateZ(${(perspective - away).toFixed(2)}px) rotateX(${(-now.pitch).toFixed(3)}deg) rotateY(${now.yaw.toFixed(3)}deg) ` +
      `translate3d(${(-now.x).toFixed(2)}px,${(-now.y).toFixed(2)}px,${(-now.z).toFixed(2)}px)`;
  }

  // ---------- the editor ----------
  const drawn = { state: -1, tree: -1, terminal: -1, panel: -2, note: -2, file: '', lines: [] as number[] };

  function drawTree(stageOf: number, typed: string, open: string) {
    const fold = (isOpen: boolean) => icon(isOpen ? 'M5 9l7 7 7-7' : 'M9 5l7 7-7 7');
    const row = (depth: number, html: string, kind = '') => `<div class="row ${kind}" style="padding-left:${14 + depth * 17}px">${html}</div>`;
    const file = (depth: number, name: string, kind = '') => row(depth, fileMark(name) + name, (name === open ? 'on ' : '') + kind);

    const rows = [
      row(0, fold(true) + 'my-app', 'root'),
      row(1, fold(false) + 'node_modules'),
      row(1, fold(true) + 'server'),
      row(2, fold(stageOf > 0) + 'functions'),
    ];
    if (stageOf === 1) {
      rows.push(row(3, fileMark('todos.ts') + `<u>${typed}|</u>`));
    } else if (stageOf === 2) {
      rows.push(file(3, 'todos.ts', 'new'));
    }
    rows.push(
      file(2, 'define.ts'),
      row(1, fold(true) + 'src'),
      file(2, 'App.auwla'),
      file(2, 'main.ts'),
      file(2, 'style.css'),
      file(1, 'index.html'),
      file(1, 'package.json'),
      file(1, 'server.ts'),
      file(1, 'vite.config.ts'),
    );
    part('tree').innerHTML = rows.join('');
  }

  function drawNote(t: number) {
    const index = lastAt(data.notes, t);
    const note = data.notes[index];
    if (index !== drawn.note) {
      drawn.note = index;
      if (note?.text) {
        part('note').textContent = note.text;
      }
    }

    const moved = note ? clamp((t - note.t) / .3) : 1;
    let shown = 0;
    if (note?.text) {
      shown = calm ? 1 : 1 - (1 - moved) ** 3;
    } else if (note && !calm) {
      shown = 1 - moved;
    }
    part('note').style.opacity = String(shown);
    part('note').style.transform = `translateY(${(1 - shown) * 24}px)`;
  }

  function drawLines(lines: number[], current: number) {
    const box = part('lines');
    while (box.children.length < lines.length) {
      const line = document.createElement('div');
      line.dataset.n = String(box.children.length + 1);
      box.append(line);
    }
    while (box.children.length > lines.length) {
      box.lastChild!.remove();
    }
    drawn.lines.length = Math.min(drawn.lines.length, lines.length);

    for (const [index, line] of lines.entries()) {
      const element = box.children[index]!;
      if (drawn.lines[index] !== line) {
        element.innerHTML = data.lines[line]!;
        drawn.lines[index] = line;
      }
      element.classList.toggle('on', index === current);
    }
  }

  function selection(from: [number, number], to: [number, number]): string {
    const lines = part('lines').children;
    let html = '';
    for (let n = from[0]; n <= to[0]; n++) {
      const start = n === from[0] ? from[1] : 0;
      const end = n === to[0] ? to[1] : lines[n]!.textContent!.length + 1;
      html += `<i style="top:${n * LINE}px;left:${LINE_START + start * LETTER}px;width:${(end - start) * LETTER}px"></i>`;
    }
    return html;
  }

  function blinks(t: number, since: number): string {
    return t - since < .5 || (t * 1.8) % 2 < 1 ? '1' : '0';
  }

  /** The last lines of the terminal that is open: a few under the code, or as many as the editor holds. */
  function drawTerminal(t: number) {
    const last = lastAt(data.term, t);
    const panel = lastAt(data.panel, t);
    if (last === drawn.terminal && panel === drawn.panel) {
      return;
    }
    drawn.terminal = last;
    drawn.panel = panel;

    const isBig = Boolean(data.panel[panel]?.big);
    part('editor').classList.toggle('only-terminal', isBig);
    const lines = data.term.slice(0, last + 1);
    const opened = Math.max(0, lines.findLastIndex((line) => line.c));
    part('terminal').innerHTML = lines
      .slice(Math.max(opened, lines.length - (isBig ? 26 : 4)))
      .map((line) => `<div>${line.s || ' '}</div>`)
      .join('');
  }

  function drawEditor(t: number) {
    const index = Math.max(0, lastAt(data.editor, t));
    const state = data.editor[index]!;
    const treeIndex = Math.max(0, lastAt(data.tree, t));
    const tree = data.tree[treeIndex]!;
    if (treeIndex !== drawn.tree || state.f !== drawn.file) {
      drawTree(tree.n, tree.v ?? '', state.f);
      drawn.tree = treeIndex;
    }

    drawNote(t);
    const caret = part('caret');
    caret.style.opacity = blinks(t, state.t);

    drawTerminal(t);

    if (index === drawn.state) {
      return;
    }
    drawn.state = index;

    const [line, column] = state.c;
    drawLines(state.l, line);
    part('scroll').style.transform = `translateY(${-state.y * LINE}px)`;
    caret.style.left = `${LINE_START + column * LETTER}px`;
    caret.style.top = `${line * LINE}px`;
    part('selection').innerHTML = state.s ? selection(...state.s) : '';
    part('position').textContent = `Ln ${line + 1}, Col ${column + 1}`;

    const popup = part('popup');
    popup.style.display = state.p ? '' : 'none';
    if (state.p) {
      const [typed, words] = state.p;
      popup.style.left = `${LINE_START + (column - typed) * LETTER - 40}px`;
      popup.style.top = `${line * LINE}px`;
      popup.innerHTML = words.map(([kind, word]) => (
        `<div class="${kind}">${icon(SUGGESTION[kind]!)}<span><b>${word.slice(0, typed)}</b>${word.slice(typed)}</span></div>`
      )).join('');
    }

    const files = tree.n === 2 ? ['App.auwla', 'todos.ts'] : ['App.auwla'];
    part('tabs').innerHTML = files.map((file) => (
      `<div class="${file === state.f ? 'on' : ''}">${fileMark(file)}${file}<em>${file === state.f && state.d ? '●' : '×'}</em></div>`
    )).join('');

    if (drawn.file !== state.f) {
      const onServer = state.f === 'todos.ts';
      part('crumbs').textContent = (onServer ? 'server  ›  functions  ›  ' : 'src  ›  ') + state.f;
      part('language').textContent = onServer ? 'TypeScript' : 'Auwla';
      drawn.file = state.f;
    }
  }

  // ---------- the browsers, showing the recorded pages ----------
  const pen = document.createElement('canvas').getContext('2d')!;
  const browsers = {} as Record<BrowserId, BrowserWindow & { state: number; caret: HTMLElement | null }>;
  for (const id of BROWSERS) {
    browsers[id] = { ...drawBrowser(face(id), data.css, data.toolsCss), state: -2, caret: null };
  }

  function showPage(id: BrowserId, state: BrowserState | undefined) {
    const browser = browsers[id];
    browser.page.innerHTML = !state || state.h < 0 ? '' : data.pages[state.h]!;
    browser.caret = null;

    browser.tools.innerHTML = state?.d === undefined ? '' : data.tools[state.d]!;
    browser.tools.querySelector('textarea')?.append(state?.n ?? '');

    const input = browser.page.querySelector('input');
    if (input && state?.f) {
      input.className = 'focus';
      pen.font = '500 20px "Segoe UI", system-ui, sans-serif';
      const caret = document.createElement('div');
      caret.className = 'caret';
      caret.style.left = `${130 + 18 + Math.min(pen.measureText(input.value).width, 250)}px`;
      caret.style.top = '160px';
      browser.page.append(caret);
      browser.caret = caret;
    }
  }

  function drawPointer(id: BrowserId, t: number) {
    const { pointer, page, tools } = browsers[id];
    const index = lastAt(data.mouse[id], t);
    const from = data.mouse[id][index];
    const to = data.mouse[id][index + 1];
    pointer.style.opacity = from ? '1' : '0';
    if (!from) {
      return;
    }

    let { x, y } = from;
    if (to) {
      const k = clamp((t - from.t) / (to.t - from.t || 1));
      const eased = k * k * (3 - 2 * k);
      x += (to.x - from.x) * eased;
      y += (to.y - from.y) * eased - Math.sin(k * Math.PI) * Math.abs(to.x - from.x) * .06;
    }
    pointer.style.transform = `translate(${x - 3}px,${y + 82}px) scale(${from.p ? .8 : 1})`;
    const overButton = (from.x > 500 || !page.querySelector('input')) && !tools.firstChild;
    page.querySelector('button')?.classList.toggle('down', Boolean(from.p) && overButton);
  }

  function drawPage(id: BrowserId, t: number) {
    const browser = browsers[id];
    const index = lastAt(data.tabs[id], t);
    const state = data.tabs[id][index];
    if (index !== browser.state) {
      browser.state = index;
      showPage(id, state);
    }

    if (state && typeof state.born === 'number') {
      const item = browser.page.querySelector<HTMLElement>('li:last-child');
      const faded = clamp((t - state.born - MARKED) / FADING);
      const pop = Math.min(1, (t - state.born) / .22);
      item?.style.setProperty('--on', `${(1 - faded) * 100}%`);
      item?.style.setProperty('transform', `scale(${1 + Math.sin(pop * Math.PI) * .05})`);
    }
    if (browser.caret && state) {
      browser.caret.style.opacity = blinks(t, state.t);
    }

    drawPointer(id, t);
    const loading = data.chrome[id][lastAt(data.chrome[id], t)];
    browser.reload.classList.toggle('wait', Boolean(loading?.r));
  }

  /** The second browser comes in when it's opened. */
  function drawSecondBrowser(t: number) {
    const k = clamp((t - data.tabs.B[0]!.t) / 1.1);
    const eased = calm ? Number(k > 0) : 1 - (1 - k) ** 3;
    const spot = place.B!;
    const left = 1 - eased;
    slab('B').style.visibility = k ? '' : 'hidden';
    slab('B').style.transform = `translate3d(${spot.x + left * 900}px,${spot.y}px,${spot.z + left * 500}px) rotateY(${spot.r - left * 35}deg)`;
    stage.querySelector<HTMLElement>('[data-shadow="B"]')?.style.setProperty('opacity', String(eased));
  }

  // ---------- time ----------
  let time = 0;
  let playing = false;
  let seen = true;
  let last = 0;
  let request = 0;

  function render() {
    drawSecondBrowser(time);
    drawCamera(time);
    drawEditor(time);
    drawPage('A', time);
    drawPage('B', time);
    onTime(time);
  }

  function frame(now: number) {
    const passed = Math.min(.1, (now - last) / 1000);
    last = now;
    if (playing && seen) {
      time = (time + passed) % data.length;
      render();
    }
    request = requestAnimationFrame(frame);
  }

  const visible = new IntersectionObserver(([entry]) => {
    seen = entry!.isIntersecting;
  }, { threshold: .15 });
  visible.observe(stage);

  const resized = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = stage;
    // The first call comes at once, with the size the film was just built for.
    if (!clientWidth || !clientHeight || (clientWidth === width && clientHeight === height)) {
      return;
    }
    width = clientWidth;
    height = clientHeight;
    if (width / height < 1.3 !== tall) {
      tall = !tall;
      build();
    }
    drawWindows();
    render();
  });

  build();
  drawWindows();
  render();
  resized.observe(stage);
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
      stage.replaceChildren();
    },
  };
}
