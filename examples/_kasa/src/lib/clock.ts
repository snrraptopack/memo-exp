// A shared "now" for relative times ("5 min ago"). It ticks every 30 seconds in the browser, so
// every label that reads it stays current without its own timer.

export const clock = { now: Date.now() };

$effect(() => {
  const timer = setInterval(() => {
    clock.now = Date.now();
  }, 30_000);
  return () => clearInterval(timer);
});
