import type { EventModifier } from '@auwla/events';

/** An event modifier of the app's own: `@click.felt={…}` also gives the finger a light tap, on a phone. */
export const felt: EventModifier = (next) => (event) => {
  navigator.vibrate?.(10);
  return next(event);
};
