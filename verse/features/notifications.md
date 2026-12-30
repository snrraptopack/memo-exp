# Notifications

Show a message outside the app, from the app itself.

```ts
async function remind() {
  if (await Notification.requestPermission() !== 'granted') return;
  new Notification('Ama', { body: 'See you at six', tag: 'room-7', navigate: '/r/room-7' });
}
```

- Ask when the person has just done something that explains why, not as the app opens. After two refusals,
  Android stops showing the question. [What the person allows](./permissions.md) has what you can do then.
- One with the same `tag` takes the place of the last, so ten messages from one room don't fill the screen.
- **`navigate` is the page that a press opens**, also when Android has closed the app since. The phone's back button then leads to your
  first page.
- `onclick` runs too, if the app was still running. Call `event.preventDefault()` in it to stay where you are.
- Not every browser knows `navigate` yet. For those, go there in `onclick` too: `note.onclick = () => navigate('/r/room-7')`. The app
  doesn't open the page twice.
- **Your app must be running to show one.** After someone leaves it, Android lets it go on for a while and
  then stops it. News that must always arrive needs a push from a server, which is not built yet.
- To see whether a device has them, use `typeof Notification !== 'undefined'`.
