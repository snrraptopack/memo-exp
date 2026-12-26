/**
 * Where something is while a finger or a spring moves it. A spring starts with the speed that the finger had, and can be
 * caught in the middle, so nothing jumps.
 */
import { wantsLessMotion } from './reduced';

export interface SpringOptions {
  /** The speed it starts with, in pixels per second. */
  vx?: number;
  vy?: number;
  stiffness?: number;
  damping?: number;
  /** Done as soon as this holds, for what flies off the screen. */
  until?: (x: number, y: number) => boolean;
}

const LONGEST_STEP = 1 / 30;

/** In pixels per second, for what is only pushed. */
const SLOWEST_FLIGHT = 700;

export class Mover {
  x = 0;
  y = 0;
  private frame = 0;
  private settle: (() => void) | undefined;
  private isGone = false;

  constructor(private readonly draw: (x: number, y: number) => void) {}

  /** Be here now. Ends any spring. */
  place(x: number, y: number): void {
    if (this.isGone) {
      return;
    }
    this.stop();
    this.x = x;
    this.y = y;
    this.draw(x, y);
  }

  stop(): void {
    if (this.isGone) {
      return;
    }
    cancelAnimationFrame(this.frame);
    this.settle?.();
    this.settle = undefined;
  }

  /**
   * Fly off to one side, until it is past `edge`. That happens once: what is gone cannot be caught, nor thrown again.
   * Answers whether this was that time.
   */
  async fling(way: 1 | -1, edge: number, { vx = 0, vy = 0 } = {}): Promise<boolean> {
    if (this.isGone) {
      return false;
    }
    const flight = this.spring(way * edge * 1.4, this.y + vy * 0.25, {
      vx: way * Math.max(SLOWEST_FLIGHT, Math.abs(vx)),
      vy,
      stiffness: 60,
      damping: 12,
      until: (x) => Math.abs(x) > edge,
    });
    this.isGone = true;
    await flight;
    return true;
  }

  /** Go there as on a spring. Settles once it is there, or was stopped. */
  spring(toX: number, toY: number, options: SpringOptions = {}): Promise<void> {
    if (this.isGone) {
      return Promise.resolve();
    }
    this.stop();
    if (wantsLessMotion()) {
      this.place(toX, toY);
      return Promise.resolve();
    }

    const { stiffness = 320, damping = 24, until } = options;
    let { vx = 0, vy = 0 } = options;
    let last = performance.now();

    return new Promise((resolve) => {
      this.settle = resolve;

      const step = (now: number) => {
        const seconds = Math.min(LONGEST_STEP, Math.max(0, now - last) / 1000);
        last = now;
        vx += (-stiffness * (this.x - toX) - damping * vx) * seconds;
        vy += (-stiffness * (this.y - toY) - damping * vy) * seconds;
        this.x += vx * seconds;
        this.y += vy * seconds;

        const isThere = Math.abs(this.x - toX) + Math.abs(this.y - toY) < 0.4 && Math.abs(vx) + Math.abs(vy) < 6;
        if (isThere || until?.(this.x, this.y) === true) {
          if (isThere) {
            this.x = toX;
            this.y = toY;
          }
          this.draw(this.x, this.y);
          this.settle = undefined;
          resolve();
          return;
        }

        this.draw(this.x, this.y);
        this.frame = requestAnimationFrame(step);
      };

      this.frame = requestAnimationFrame(step);
    });
  }
}
