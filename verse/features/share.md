# Share

```ts
await navigator.share({ title: 'Banter', text: 'Join my room', url });
```

It opens the phone's own list of apps to send something with.

In a browser, `share` ends when the person has picked an app, and fails when they pick
none. Android doesn't say, so there it ends as soon as the choice is on the screen. Files can't be
shared from a native app yet.

## Show the button only where it works

```auwla
export function ShareButton({ url }: { url: string }) {
  let canShare = false;

  // In an effect, as the server that renders the page has no phone to ask.
  $effect(() => {
    canShare = 'share' in navigator;
  });

  return (
    <View>
      if (canShare) {
        <View class="button" onClick={() => void navigator.share({ url })}>
          <Text>"Share"</Text>
        </View>
      }
    </View>
  );
}
```
