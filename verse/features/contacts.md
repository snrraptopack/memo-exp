# Choose a contact

```ts
const [friend] = await navigator.contacts.select(['name', 'tel']);
if (friend !== undefined) {
  invite(friend.name?.[0], friend.tel?.[0]);
}
```

It opens the phone's own list. The person taps someone, and **your app gets only that one**. So it needs no permission, and there is
nothing to add to `native.config.ts`.

- You get a list, as on the web: one person on a phone, or none when they went back.
- Each thing you asked for is a list too: `friend.tel` is `['020 123 4567']`. It is empty when there is none.
- Ask for any of `name`, `tel` and `email`. Android gives a number **or** an email address with the name. Asked for both, the person
  chooses a number, and `email` stays empty.
- A number is as the person saved it, with spaces or without a country's code. Tidy it on your server before you compare two.

## Show the button only where it works

Only Android's browsers have it on the web, and a PC's app has none:

```auwla
export function Invite({ onChosen }: { onChosen: (name: string, number: string) => void }) {
  let canChoose = false;

  $effect(() => {
    canChoose = 'contacts' in navigator;
  });

  async function choose() {
    const [friend] = await navigator.contacts.select(['name', 'tel']);
    if (friend !== undefined) {
      onChosen(friend.name?.[0] ?? '', friend.tel?.[0] ?? '');
    }
  }

  return (
    <div>
      if (canChoose) {
        <button type="button" @click=choose>"Choose from contacts"</button>
      }
    </div>
  );
}
```

Keep a field to type a number in as well. Not everyone they want to add is in their phone.

**All contacts at once** is another matter: the app would see everyone. That takes a permission and a
[plugin](../../docs-next/native/plugins.md#permissions), whose page has that very example.
