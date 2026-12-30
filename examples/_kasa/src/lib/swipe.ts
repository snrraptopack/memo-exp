// Swipe gestures for callback refs: `<div ref={swipe({ ... })}>`. The element follows the finger
// through `onMove` (set styles directly, no reactive state per frame), and `onEnd` says whether the
// swipe went far enough. A swipe locks to one axis after a few pixels, so the other axis still
// scrolls normally.

export type Direction = 'left' | 'right' | 'up' | 'down';

export type SwipeOptions = {
  /** Which way the gesture tracks. Default: horizontal. */
  axis?: 'x' | 'y' | 'both';
  /** Distance that counts as a swipe, in pixels. Default 70. */
  threshold?: number;
  /** Ignore mouse drags (touch and pen only). Default true. */
  touchOnly?: boolean;
  /** Only start when the touch begins within this many pixels of the left edge. */
  fromLeftEdge?: number;
  onMove?: (dx: number, dy: number, element: HTMLElement) => void;
  onEnd?: (direction: Direction | null, dx: number, dy: number, element: HTMLElement) => void;
};

const LOCK_DISTANCE = 8;

export function swipe(options: SwipeOptions) {
  const axis = options.axis ?? 'x';
  const threshold = options.threshold ?? 70;
  const touchOnly = options.touchOnly ?? true;

  return (target: Element) => {
    const element = target as HTMLElement;
    let id: number | null = null;
    let startX = 0;
    let startY = 0;
    let locked: 'x' | 'y' | null = null;
    let tracking = false;
    // Set once a swipe moved, so the click that ends it isn't taken as a tap.
    let suppressClick = false;

    // Let the browser keep scrolling along the other axis.
    element.style.touchAction = axis === 'x' ? 'pan-y' : axis === 'y' ? 'pan-x' : 'none';

    function down(event: PointerEvent) {
      if (touchOnly && event.pointerType === 'mouse') return;
      if (options.fromLeftEdge !== undefined && event.clientX > options.fromLeftEdge) return;
      id = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      locked = null;
      tracking = false;
      suppressClick = false;
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== id) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (locked === null) {
        if (Math.abs(dx) < LOCK_DISTANCE && Math.abs(dy) < LOCK_DISTANCE) return;
        locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (axis !== 'both' && locked !== axis) {
          id = null;
          return;
        }
        tracking = true;
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // The pointer already ended; tracking carries on without capture.
        }
      }
      if (!tracking) return;
      options.onMove?.(axis === 'y' ? 0 : dx, axis === 'x' ? 0 : dy, element);
    }

    function up(event: PointerEvent) {
      if (event.pointerId !== id) return;
      id = null;
      if (!tracking) return;
      tracking = false;
      const dx = axis === 'y' ? 0 : event.clientX - startX;
      const dy = axis === 'x' ? 0 : event.clientY - startY;
      let direction: Direction | null = null;
      if (event.type !== 'pointercancel') {
        if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) >= threshold) direction = dx > 0 ? 'right' : 'left';
        else if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) >= threshold) direction = dy > 0 ? 'down' : 'up';
      }
      options.onEnd?.(direction, dx, dy, element);
    }

    function click(event: MouseEvent) {
      if (suppressClick) {
        event.stopPropagation();
        event.preventDefault();
        suppressClick = false;
      }
    }

    function markMoved(event: PointerEvent) {
      if (tracking && event.pointerId === id) suppressClick = true;
    }

    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointermove', markMoved);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('click', click, true);
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointermove', markMoved);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      element.removeEventListener('click', click, true);
    };
  };
}

/** Moves an element with the finger, with resistance past `limit`. */
export function follow(element: HTMLElement, dx: number, dy: number, limit = 120) {
  const damp = (value: number) => (Math.abs(value) <= limit ? value : Math.sign(value) * (limit + (Math.abs(value) - limit) * 0.25));
  element.style.transition = 'none';
  element.style.transform = `translate(${damp(dx)}px, ${damp(dy)}px)`;
}

/** Springs an element back to where it started. */
export function settle(element: HTMLElement) {
  element.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.2)';
  element.style.transform = '';
}
