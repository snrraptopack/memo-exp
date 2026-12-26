/**
 * Dragging with a finger or a mouse: `<div ref={drag({ axis: 'x', onMove, onEnd })}>`. The styles are set in `onMove`, and
 * no state changes for each move. Give the element the matching `touch-action`, so the page scrolls the other way.
 */

export interface Pull {
  /** How far from where it began, in pixels. */
  dx: number;
  dy: number;
  /** How fast it goes now, in pixels per second. */
  vx: number;
  vy: number;
}

export interface DragOptions {
  /** The way it is dragged. A finger that goes the other way first is left to the page. */
  axis?: 'x' | 'y' | 'both';
  onStart?: () => void;
  onMove: (pull: Pull) => void;
  /** The finger is gone. `isCancelled` when the browser took it, for a scroll or a call. */
  onEnd: (pull: Pull, isCancelled: boolean) => void;
  /** It was pressed, and not dragged. */
  onTap?: () => void;
}

/** From here on a press is a drag. */
const SLOP = 6;

/** The speed is that of the last moment, in milliseconds. */
const RECENT = 90;

/** Two moves can come in the same moment, which would be an endless speed. */
const SHORTEST = 8;

export function drag({ axis = 'both', onStart, onMove, onEnd, onTap }: DragOptions) {
  return (target: Element) => {
    const element = target as HTMLElement;
    let pointer: number | undefined;
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let trail: { x: number; y: number; at: number }[] = [];
    let pull: Pull = { dx: 0, dy: 0, vx: 0, vy: 0 };

    /** Where it is now, and how fast it came here from where it was a moment ago. */
    function follow(event: PointerEvent): Pull {
      const now = performance.now();
      const before = trail.filter(({ at }) => now - at < RECENT);
      const from = before[0] ?? trail.at(-1)!;
      trail = [...before, { x: event.clientX, y: event.clientY, at: now }];

      const seconds = Math.max(SHORTEST, now - from.at) / 1000;
      pull = {
        dx: axis === 'y' ? 0 : event.clientX - startX,
        dy: axis === 'x' ? 0 : event.clientY - startY,
        vx: axis === 'y' ? 0 : (event.clientX - from.x) / seconds,
        vy: axis === 'x' ? 0 : (event.clientY - from.y) / seconds,
      };
      return pull;
    }

    /** What it was at the last move. The speed is gone when the finger rested before it let go. */
    function lastPull(): Pull {
      const hasRested = performance.now() - trail.at(-1)!.at > RECENT;
      return hasRested ? { ...pull, vx: 0, vy: 0 } : pull;
    }

    function down(event: PointerEvent) {
      if (pointer !== undefined || event.button > 0) {
        return;
      }
      pointer = event.pointerId;
      isDragging = false;
      startX = event.clientX;
      startY = event.clientY;
      trail = [{ x: startX, y: startY, at: performance.now() }];
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointer) {
        return;
      }
      if (!isDragging) {
        const x = event.clientX - startX;
        const y = event.clientY - startY;
        const across = Math.abs(x);
        const along = Math.abs(y);
        if (Math.max(across, along) < SLOP) {
          return;
        }
        if ((axis === 'x' && along > across) || (axis === 'y' && across > along)) {
          pointer = undefined;
          return;
        }
        isDragging = true;
        // It begins where the press became a drag, or it would jump by those few pixels. The finger may be further already.
        const passed = SLOP / Math.hypot(x, y);
        startX += x * passed;
        startY += y * passed;
        element.setPointerCapture(event.pointerId);
        onStart?.();
      }
      onMove(follow(event));
    }

    function up(event: PointerEvent) {
      if (event.pointerId !== pointer) {
        return;
      }
      pointer = undefined;
      if (isDragging) {
        isDragging = false;
        onEnd(lastPull(), event.type === 'pointercancel');
      } else if (event.type === 'pointerup') {
        onTap?.();
      }
    }

    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
    };
  };
}
