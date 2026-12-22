# Leaving the app and coming back

```ts
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveDraft();
});
```

On a phone the app is hidden when the person goes to another app or turns the screen off. On the desktop
it is hidden when the window is minimized.
