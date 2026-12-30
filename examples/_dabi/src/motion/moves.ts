/** The small moves that things make by themselves. */
import { wantsLessMotion } from './reduced';

function play(element: Element | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<unknown> {
  if (element === undefined || wantsLessMotion()) {
    return Promise.resolve();
  }
  return element.animate(frames, options).finished.catch(() => undefined);
}

/** No, that does not go. */
export function shake(element: Element | undefined): Promise<unknown> {
  return play(element, [
    { transform: 'translateX(0px)' },
    { transform: 'translateX(-14px) rotate(-2deg)' },
    { transform: 'translateX(12px) rotate(2deg)' },
    { transform: 'translateX(-9px) rotate(-1.4deg)' },
    { transform: 'translateX(6px) rotate(1deg)' },
    { transform: 'translateX(0px)' },
  ], { duration: 420, easing: 'ease-out' });
}

/** Look, this moves. */
export function nudge(element: Element | undefined): Promise<unknown> {
  return play(element, [
    { transform: 'rotate(0deg)' },
    { transform: 'translateX(18px) rotate(4deg)' },
    { transform: 'translateX(-14px) rotate(-3deg)' },
    { transform: 'translateX(5px) rotate(1deg)' },
    { transform: 'rotate(0deg)' },
  ], { duration: 900, easing: 'ease-in-out' });
}

/** Something was pressed, or has landed. */
export function pop(element: Element | undefined): Promise<unknown> {
  return play(element, [
    { transform: 'scale(1)' },
    { transform: 'scale(1.22)' },
    { transform: 'scale(0.94)' },
    { transform: 'scale(1)' },
  ], { duration: 320, easing: 'ease-out' });
}

/** A row that leaves gives its place to the ones below. */
export function fold(element: Element): Promise<unknown> {
  const { height } = element.getBoundingClientRect();
  return play(element, [
    { height: `${height}px`, marginBottom: '12px', opacity: 1 },
    { height: '0px', marginBottom: '0px', opacity: 0 },
  ], { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' });
}
