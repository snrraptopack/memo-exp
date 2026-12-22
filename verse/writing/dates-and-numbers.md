# Dates, numbers and random ids

These work as they do in a browser, with nothing to import:

```auwla
<Text>sentAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })</Text>
<Text>total.toLocaleString('en-GH', { style: 'currency', currency: 'GHS' })</Text>
```

## Which language is used

Pass `undefined`, or leave the language out, to write in the person's own language. That is usually what
you want.

An app on a phone does not carry every language, as a browser does. It has:

- the languages the person has chosen on their phone (the first three), or the one of their PC;
- the ones your code names, such as `'en-GH'` above, which the build finds and puts in the app;
- American English.

Asked for any other, it writes in the person's own language, as the web does for a language a browser
lacks. The build cannot find a language your code puts together as it runs, so write those out somewhere:
`const LANGUAGES = ['fr-FR', 'de-DE']`.

On Android, the phone's setting for 24 hours is followed too.

## What there is

| You write | Example |
| --- | --- |
| `date.toLocaleDateString()`, `toLocaleTimeString()`, `toLocaleString()`, `Intl.DateTimeFormat` | `22 December 2026`, `5:05 pm` |
| `number.toLocaleString()`, `Intl.NumberFormat` | `1,234.5`, `GH₵20.00`, `45%`, `1.2K` |
| `Intl.RelativeTimeFormat` | `5 minutes ago`, `yesterday` |
| `Intl.PluralRules` | which form of a word goes with a number |
| `Intl.Segmenter` | the letters or words of a text, an emoji being one letter |
| `crypto.randomUUID()`, `crypto.getRandomValues()` | ids nobody can guess |

## What there is not

- A time zone other than the device's own and `'UTC'`. Naming one stops with a message that says so.
- `style: 'unit'` and scientific numbers, which stop with a message too.
- The rest of `Intl`: `Collator`, `ListFormat`, `DisplayNames`, and sentences in `Segmenter`. And `crypto.subtle`.
- `crypto` at the top of a module. The phone gives the app its randomness as it starts, so call it in a
  component or a handler. Formatters can be made anywhere.
- In Lynx Explorer: `crypto`, and the person's own language. Both need the app itself.

An app that uses none of these carries nothing for them. One that writes a date is about 45 kB larger, and
5 kB more for each language it names.
