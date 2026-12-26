/**
 * Chain-ordered one-shot modifier (`once`).
 *
 * Unlike native `addEventListener(..., { once: true })`, placing `once` after
 * a guard (`@keydown.enter.once={submit()}`) only consumes its shot after the
 * guard passes. Once reached, it calls `context.off()` to remove the native
 * listener immediately without cancelling downstream timers (such as
 * `@click.once.debounce(300)`).
 */
import type { EventHandler, GenericEventModifier, ModifierContext } from './types';

export function once(): GenericEventModifier {
  return <E extends Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    let fired = false;

    return (event: E): unknown => {
      if (fired) return;
      fired = true;
      context.off();
      return next(event);
    };
  };
}
