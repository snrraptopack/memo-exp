/**
 * How many times slower than this computer a phone is. Lighthouse always takes four times, which makes the same page look
 * quick on a strong computer and slow on a weak one, or on one that is busy. So this computer does a small piece of work
 * first.
 */

/**
 * How often PageSpeed's phone does the piece of work in a second. Found with a page whose numbers PageSpeed had given:
 * slowed down to this many rounds, the browser gives the same.
 */
const PHONE_ROUNDS = 48;

/** A browser slowed down more than this no longer behaves as a phone does. */
const MOST = 8;

/**
 * The piece of work, run in the browser: texts, lists, elements, styles and layout, as a page's start has them. Plain
 * JavaScript alone would not do: a computer that is busy with other programs still runs it at almost full speed, while
 * everything that needs more memory takes several times as long. Gives the rounds a second.
 */
export function measureComputer(): number {
  const style = document.createElement('style');
  style.textContent = '.row { display: flex; gap: 8px; padding: 6px; border-bottom: 1px solid #ccc } .row b { flex: 1 } .row.on { padding: 9px; font-size: 18px }';
  const box = document.createElement('div');
  document.body.append(style, box);

  const started = performance.now();
  const ends = started + 500;
  let rounds = 0;
  let height = 0;

  while (performance.now() < ends) {
    let text = '';
    for (let index = 0; index < 5000; index++) text += 'a';
    const list: number[] = [];
    for (let index = 0; index < 5000; index++) list.push(text.charCodeAt(index) + index);

    box.innerHTML = Array.from({ length: 150 }, (_, index) => `<div class="row"><b>Row ${index} ${list[index]}</b><span>some words here</span><i>${rounds}</i></div>`).join('');
    height += box.offsetHeight;
    for (const row of box.children) row.classList.toggle('on');
    height += box.offsetHeight;
    rounds++;
  }

  const took = performance.now() - started;
  box.remove();
  style.remove();
  return height === 0 ? 0 : (rounds / took) * 1000;
}

/** Below 1, this computer is slower than the phone: it is very busy, or very old. */
export function slowerThanThis(roundsASecond: number): number {
  return Math.min(MOST, roundsASecond / PHONE_ROUNDS);
}
