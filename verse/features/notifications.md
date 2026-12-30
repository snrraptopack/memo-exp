# Notifications

Show a message outside the app, from the app itself.

```ts
async function remind() {
  if (await Notification.requestPermission() !== 'granted') return;
  const note = new Notification('Ama', { body: 'See you at six', tag: 'room-7' });
  note.onclick = () => navigate('/r/:code', { params: { code: 'room-7' } });
}
```

- Ask when the person has just done something that explains why, not as the app opens. After two refusals,
  Android stops showing the question. [What the person allows](./permissions.md) has what you can do then.
- One with the same `tag` takes the place of the last, so ten messages from one room don't fill the screen.
- Pressing one brings the app back, and runs `onclick` if the app was still running.
- **Your app must be running to show one.** After someone leaves it, Android lets it go on for a while and
  then stops it. News that must always arrive needs a push from a server, which is not built yet.
- To see whether a device has them, use `typeof Notification !== 'undefined'`.
