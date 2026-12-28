import { compose, cooldown, flag, type EventModifier } from '@auwla/events';

/**
 * Press-and-hold gesture modifier.
 *
 * Starts charging on `pointerdown`, streams normalized progress (`0..1`) via
 * `onProgress`, and invokes `next(event)` only if held for the full `ms`.
 * Releasing early, leaving the element, or unmounting cancels cleanly.
 */
export function holdPress(
  ms: number,
  onProgress?: (ratio: number) => void,
): EventModifier {
  return (next, { element, onCleanup }) => {
    let rafId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let active = false;

    const cancel = () => {
      if (!active && rafId === undefined && timerId === undefined) return;
      active = false;
      if (rafId !== undefined) {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      onProgress?.(0);
    };

    element?.addEventListener('pointerup', cancel);
    element?.addEventListener('pointerleave', cancel);
    element?.addEventListener('pointercancel', cancel);
    onCleanup(() => {
      cancel();
      element?.removeEventListener('pointerup', cancel);
      element?.removeEventListener('pointerleave', cancel);
      element?.removeEventListener('pointercancel', cancel);
    });

    return (event) => {
      if (event instanceof PointerEvent && event.button !== 0) return;
      cancel();
      active = true;
      const startedAt = performance.now();

      const tick = () => {
        if (!active) return;
        const elapsed = performance.now() - startedAt;
        const ratio = Math.min(1, elapsed / Math.max(1, ms));
        onProgress?.(ratio);
        if (ratio < 1) {
          rafId = requestAnimationFrame(tick);
        }
      };

      rafId = requestAnimationFrame(tick);
      timerId = setTimeout(() => {
        if (!active) return;
        active = false;
        if (rafId !== undefined) {
          cancelAnimationFrame(rafId);
          rafId = undefined;
        }
        timerId = undefined;
        onProgress?.(1);
        next(event);
        setTimeout(() => {
          if (!active) onProgress?.(0);
        }, 450);
      }, ms);
    };
  };
}

/**
 * Rapid multi-click combo modifier (e.g., triple-click to unlock).
 *
 * Tracks consecutive clicks within `windowMs`, reports the active streak via
 * `onStreak`, and fires `next(event)` once `required` clicks land in time.
 */
export function multiClick(
  required: number,
  windowMs = 750,
  onStreak?: (count: number) => void,
): EventModifier {
  return (next, { onCleanup }) => {
    let count = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      count = 0;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      onStreak?.(0);
    };

    onCleanup(reset);

    return (event) => {
      if (timerId !== undefined) clearTimeout(timerId);
      count += 1;
      onStreak?.(count);

      if (count >= required) {
        count = 0;
        timerId = undefined;
        next(event);
        timerId = setTimeout(() => {
          timerId = undefined;
          onStreak?.(0);
        }, 550);
        return;
      }

      timerId = setTimeout(reset, windowMs);
    };
  };
}

/**
 * Key-sequence detector modifier (e.g., typing `["a","u","w","l","a"]`).
 *
 * Advances one step per matching `event.key` (case-insensitive for letters),
 * resets on mismatch or inactivity, and invokes `next(event)` on completion.
 */
export function keySequence(
  sequence: readonly string[],
  onProgress?: (matched: number) => void,
  resetMs = 1800,
): EventModifier {
  return (next, { onCleanup }) => {
    let index = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      index = 0;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      onProgress?.(0);
    };

    onCleanup(reset);

    return (event) => {
      if (!(event instanceof KeyboardEvent)) return;
      const expected = sequence[index];
      if (expected === undefined) return;

      const pressed = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const target = expected.length === 1 ? expected.toLowerCase() : expected;

      if (timerId !== undefined) clearTimeout(timerId);

      if (pressed === target) {
        index += 1;
        onProgress?.(index);
        if (index === sequence.length) {
          index = 0;
          timerId = undefined;
          next(event);
          timerId = setTimeout(() => {
            timerId = undefined;
            onProgress?.(0);
          }, 900);
          return;
        }
        timerId = setTimeout(reset, resetMs);
      } else {
        // Allow restarting immediately if the mismatched key matches the first step.
        const first = sequence[0];
        const firstTarget = first !== undefined && first.length === 1 ? first.toLowerCase() : first;
        if (pressed === firstTarget) {
          index = 1;
          onProgress?.(1);
          timerId = setTimeout(reset, resetMs);
        } else {
          reset();
        }
      }
    };
  };
}

/**
 * Guard modifier that only lets events proceed when `isAllowed()` returns true.
 */
export function whenUnlocked(
  isAllowed: () => boolean,
  onBlocked?: () => void,
): EventModifier {
  return (next) => (event) => {
    if (!isAllowed()) {
      onBlocked?.();
      return;
    }
    return next(event);
  };
}

/**
 * Composed modifier combining double-submit protection (`cooldown`) with an
 * automatic async-aware CSS loading flag (`flag`).
 */
export const safeDeploy: EventModifier = compose(
  cooldown(900),
  flag('is-busy', 350),
);
