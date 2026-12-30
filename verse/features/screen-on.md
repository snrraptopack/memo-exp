# Keep the screen on

For a recipe, a map or a ticket that someone scans:

```auwla
export function Recipe() {
  $effect(() => {
    let lock: WakeLockSentinel | undefined;

    async function keepOn() {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        lock = await navigator.wakeLock.request('screen');
      }
    }

    void keepOn();
    // It ends when the person leaves the app, so ask again when they are back.
    document.addEventListener('visibilitychange', keepOn);
    return () => {
      document.removeEventListener('visibilitychange', keepOn);
      void lock?.release();
    };
  });

  return <p>"Beat the eggs."</p>;
}
```

- It needs no permission.
- `release()` lets the screen go dark by itself again. `lock.released` says whether it did.
- Use it only while it helps: a screen that stays on is what takes the most battery.
- A PC's app doesn't have it.
