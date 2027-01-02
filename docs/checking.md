# Checking your app

Before you put an app online, you want to know three things: is anything broken,
is it quick on a phone, and can everybody use it. One command looks at all of them:

```bash
npx auwla check
```

It looks at your types, builds the app, and opens its pages in the Chrome, Edge,
Brave or Chromium on your computer, without a window. The pages open as on a phone
with a slow connection. Then it tells you what to fix.

Nothing of this goes into your app, and nothing is sent anywhere.

## Read the table

First comes a line for each page:

| Column | What it says |
| --- | --- |
| Score | 0 to 100, worked out like the performance score of PageSpeed. 90 or more is good |
| First text | When the first text or picture is there |
| Main part | When the largest text or picture of the first screen is there |
| Busy | How long the page could not answer a touch while it started |
| Moves | How much of the page moved by itself. 0 is best, and 0.1 is the most that is still good |
| JavaScript | How much JavaScript the page loaded, compressed |

It looks like this:

```
  Page   Score  First text  Main part   Busy  Moves  JavaScript
  /         99       1.3 s      1.3 s  92 ms   0.00    122.5 kB
  /auth    100       1.1 s      1.1 s  32 ms   0.00    115.5 kB
```

The times are for a middling phone, whatever computer you use. Two runs can differ
by a few points. A page that doesn't do well is opened up to three times, and the best
time counts, since other programs on your computer can only slow it down. If the
computer is too busy to measure well, the result says so. Close what keeps it busy,
such as a second build, and check again.

Files from other websites, such as fonts or pictures, arrive as quickly as your own
connection brings them. On a phone they take longer.

## Read the list

Below the table is what to fix, the most important first. Each entry names the pages
that have it, where it is, and what to do:

- **Broken**: mistakes in the console, files that did not load, and links that lead
  nowhere.
- **Makes the page slower**: parts that move while the page loads, work that keeps the
  page from answering, code that is loaded and never runs, pictures that are much
  larger than they are shown, and parts that the browser had to build again though the
  server had sent them. Where code is the reason, the list names the file or the
  package, and the share of the time it took.
- **Keeps people out**: buttons, links and pictures without words for people who cannot
  see them, text that is hard to read on its background, and a missing title,
  description or language.

## Choose the pages

Without more words, the command opens every route of your app. A route with a
parameter, such as `/notes/:id`, is opened through the first link to one that it finds
on another page. It opens twelve pages at most, and names the ones it left out.

To open only some pages, write their addresses:

```bash
npx auwla check / /notes/12
```

In Git Bash on Windows, leave out the first slash: `npx auwla check notes/12`.

## Use it in a pipeline

The command ends with an error when a type is wrong or something is broken, so a
pipeline stops there. Slow pages and the third group only appear in the list.

If the browser is in an unusual place, say where:

```bash
AUWLA_CHROME_PATH=/opt/chromium/chrome npx auwla check
```

## When PageSpeed reports /_aw/live

A page with [live data](server-live.md) keeps one connection to `/_aw/live` open, so that
changes arrive by themselves. Google's PageSpeed can list it under "Browser errors were
logged to the console", with `net::ERR_TIMED_OUT`: its test ended while the connection
was still open. If the live data works in your own browser and its console is empty,
there is nothing to fix. It can take a few points off "Best Practices", and none off
"Performance".

## Pages that need a sign-in

The command opens your pages as a new visitor. A page behind a sign-in shows what such
a visitor sees, for example the sign-in page.
