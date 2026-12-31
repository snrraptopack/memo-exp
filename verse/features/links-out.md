# Links out of the app

```auwla
<a href="https://auwla.dev">"Our website"</a>
<a href="mailto:hello@example.com">"Write to us"</a>
<a href="tel:+233200000000">"Call us"</a>
```

Links to another site open in the person's browser, and your app stays where it was. Links to your
own pages (`route-to`) stay in the app.

## Links into the app

A link to your website, in a message or a mail, can open the same page in your app. Name the pages in
[`native.config.ts`](../reference/settings.md):

```ts
links: ['/alert/:id'],
```

Your website has to say that the app is yours. [Links that open your app](../../docs-next/native/links.md) has every step.
