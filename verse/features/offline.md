# Being offline

```auwla
export function OfflineNote() {
  let offline = false;

  $effect(() => {
    const read = () => {
      offline = !navigator.onLine;
    };
    read();
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    return () => {
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
    };
  });

  return (
    <View>
      if (offline) {
        <Text>"You're offline"</Text>
      }
    </View>
  );
}
```

`onLine` says whether the device has a network, not whether your server can be reached.

**Pages the person has opened before still open**, with what they showed last
([data](../writing/data-and-server.md#pages-open-with-what-they-showed-last)).

**Live data needs none of this.** It reconnects by itself, at once, when the network comes back or the
person returns to the app.
