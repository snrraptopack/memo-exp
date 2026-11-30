# Dates, numbers and languages

`toLocaleString()` formats a date or a number in the language and time zone of
whatever runs it. With a server, that is two machines: the server renders the page,
then the browser takes it over and computes every text again. If the two disagree,
the text changes in front of the reader.

## What happens

```tsx
export function Event() {
  const starts = new Date(Date.UTC(2026, 0, 15, 23, 30));

  return <p>starts.toLocaleString()</p>;
}
```

A server in UTC with US English sends `1/15/2026, 11:30:00 PM`. A reader in Tokyo
whose browser is in German sees that first, then, as the browser takes over,
`16.1.2026, 08:30:00`: another format, and another day. Numbers change the same way:
`1,234,567.891` becomes `1.234.567,891`. Nothing warns you, in development either.

## Say which language and zone

Give the language and the time zone, and both sides write the same text:

```tsx
<p>starts.toLocaleString('en-GB', { timeZone: 'Europe/London' })</p>
```

`Intl.DateTimeFormat` and `Intl.NumberFormat` take the same two arguments.

To use the reader's own, ask the server which they are, from a server function. What a
server function returned while the server rendered the page travels with the page, so
the browser uses the same answer when it takes over:

```ts
// server/functions/preferences.ts
import { getCookie } from '@auwla/server';
import { define } from '../define';

export const getPreferences = define.function({
  async get({ request }) {
    const language = request.headers.get('accept-language')?.split(',')[0] ?? 'en';
    // Set by the browser below. Until then, UTC.
    const timeZone = getCookie(request, 'tz') ?? 'UTC';
    return { language, timeZone };
  },
});
```

```tsx
import { getPreferences } from '#server-functions';

export function Event({ starts }: { starts: Date }) {
  const preferences = getPreferences();

  $effect(() => {
    // The server can't know the browser's zone. Tell it, for the next page.
    document.cookie = `tz=${Intl.DateTimeFormat().resolvedOptions().timeZone}; path=/; max-age=31536000; samesite=lax`;
  });

  return (
    <p>
      starts.toLocaleString(preferences.language, { timeZone: preferences.timeZone })
    </p>
  );
}
```

On a first visit the time shows in UTC; from the next page on, in the reader's zone.
A date that has no time, like a birthday, is best stored and sent as text
(`'2026-01-15'`), so no zone can move it to another day.

## Translating an app

Auwla has no translation API. Plain objects, chosen by the same language, are
enough for most apps:

```ts
// src/messages.ts
export const messages = {
  en: { greeting: (name: string) => `Hello, ${name}`, notes: 'Notes' },
  de: { greeting: (name: string) => `Hallo, ${name}`, notes: 'Notizen' },
};

export type Language = keyof typeof messages;

export function messagesFor(language: string) {
  const base = language.split('-')[0] as Language;
  return messages[base] ?? messages.en;
}
```

```tsx
import { getPreferences } from '#server-functions';
import { messagesFor } from './messages';

export function Header({ name }: { name: string }) {
  const preferences = getPreferences();
  const text = messagesFor(preferences.language);

  return (
    <header>
      <h1>text.greeting(name)</h1>
      <a route-to="/notes">text.notes</a>
    </header>
  );
}
```

The language comes from the server, so the server's text and the browser's match.
To let readers choose, save their choice in a cookie with a server function, read it
in `getPreferences` before `accept-language`, and load the next page in full.

Each language's messages are in the browser's files. With many languages or long
texts, load one language at a time from a server function instead of importing them
all.
