import type { FilmData } from './data';

export function icon(path: string): string {
  return `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;
}

const BACK = 'M19 12H5M11 6l-6 6 6 6';
const FORWARD = 'M5 12h14M13 6l6 6-6 6';
const RELOAD = 'M19 12a7 7 0 1 1-2-5l2 2M19 4v5h-5';

export interface BrowserWindow {
  /** Where the recorded pages are put. */
  page: HTMLElement;
  /** Where the recorded devtools are put, over the page. */
  tools: HTMLElement;
  pointer: HTMLElement;
  reload: SVGElement;
}

/**
 * Draws a browser into `face`. Its page is in a shadow root, as the app's own styles belong to it alone, and the
 * devtools are in one of theirs over it.
 */
export function drawBrowser(face: HTMLElement, css: string, toolsCss = ''): BrowserWindow {
  face.innerHTML = `
    <div class="strip">
      <span class="lights"><i></i><i></i><i></i></span>
      <div class="tab">My app<s>×</s></div>
      <span class="plus">+</span>
    </div>
    <div class="tools">${icon(BACK)}${icon(FORWARD)}${icon(RELOAD)}<span class="address">127.0.0.1:5199</span></div>
    <div class="view"></div>
    <svg class="pointer" viewBox="0 0 25 30"><path d="M3 2v21l5.500-4.800 3.600 8.300 4-1.700-3.600-8.200h7.300z" fill="#111" stroke="#fff" stroke-width="1.800"/></svg>`;

  const view = face.querySelector('.view')!.attachShadow({ mode: 'open' });
  view.innerHTML = `
    <style>
      ${css.replace('input:focus', 'input.focus')}
      .page { position: relative; width: 720px; height: 560px; overflow: hidden; }
      main { position: relative; }
      .caret { position: absolute; width: 2px; height: 24px; background: #16181d; }
      button.down { background: #343943; }
      li {
        position: relative;
        z-index: 0;
        transform-origin: 0 50%;
      }
      li::before {
        position: absolute;
        z-index: -1;
        inset: 3px -14px;
        border-radius: 12px;
        background: color-mix(in srgb, var(--light) var(--on, 0%), transparent);
        content: '';
      }
      /* What is fixed in the devtools is fixed to this box, as it has a transform. */
      .over { position: absolute; inset: 0; transform: translateZ(0); }
    </style>
    <div class="page"></div>
    <div class="over"></div>`;

  const over = view.querySelector('.over')!.attachShadow({ mode: 'open' });
  over.innerHTML = `<style>${toolsCss}</style><div></div>`;

  return {
    page: view.querySelector<HTMLElement>('.page')!,
    tools: over.querySelector('div')!,
    pointer: face.querySelector<HTMLElement>('.pointer')!,
    reload: face.querySelectorAll<SVGElement>('.tools svg')[2]!,
  };
}

/** How many items the list of a recorded page has. */
export function itemsOf(data: FilmData, page: number): number {
  return page < 0 ? -1 : data.pages[page]!.split('<li').length - 1;
}
