# Checking a finished app

**Folder:** `check/`, exported as `@auwla/compiler/check`

`auwla check` looks at the types, builds the app, opens its pages as somebody with a phone and a slow connection does,
and says what to fix. A build tool connects it: it builds, starts the built app, and hands over the address, the
routes of the [build report](project.md#build-report) and the browser's source maps (`packages/vite/src/check.ts`).
Everything else is here.

It is not another Lighthouse. Lighthouse sees a page; this knows the app, so it names the module whose code took the
time or never ran, and the parts that the browser built again though the server had sent them.

## Files

| File | What it does |
| --- | --- |
| `index.ts` | `checkApp`: which pages to open, and everything for one page in order |
| `browser.ts` | Finds the Chrome, Edge, Brave or Chromium of the person, opens it with an empty profile, and speaks the DevTools protocol with it |
| `phone-line.ts`, `certificate.ts` | The server in front of the app's: HTTP/2, compressed, with a phone's delay and bandwidth |
| `phone-speed.ts` | How many times slower than this computer a phone is |
| `visit.ts` | Opens a page, and waits until it rests |
| `in-page.ts` | What runs inside the page: movements, long work, what was built again, pictures, contrast, links |
| `built-code.ts` | Whose code a place in a built file is |
| `score.ts` | Lighthouse's score, without its Speed Index |
| `findings.ts` | What to fix, from all of that |
| `print.ts` | The text for a terminal |

## Rules

- **Nothing of it is in an app.** It looks at the build that `auwla build` makes. The source maps are taken out of the
  bundle while it is written, so `dist/` is the same as without the check.
- **Nothing is downloaded,** and nothing of the person's browser is touched: its profile is a new folder that is
  deleted afterwards.
- **A finding is something that the app's author can change,** and says where it is and what to do. What the framework
  brings and does not use is no finding. It is our work.
- **The same on several pages is one finding.**
- **The slow line is a server of ours and not Chrome's own slowing.** Chrome delays each request as if it opened a
  connection of its own, which punishes an app for its small files. A deployed app sends them over one connection, the
  important ones first.
- **The phone is not "four times slower".** The same page would be quick on a strong computer and slow on a weak one.
  So the computer does a piece of work like a page's first (`measureComputer`: texts, lists, rows, layout), and the browser
  is slowed down by what is left to a phone. `PHONE_ROUNDS` says how much of it a phone does, and was set by comparing pages
  with what PageSpeed says of them.
- **The best of up to three visits counts.** Other programs on the computer can make a page slower and never quicker. A page
  with 95 points or more is opened once. Before each visit the computer is measured again. When it is slower than a phone,
  the result says so.
- **What watches the code has a visit of its own,** as watching makes the code slower. Which code runs is looked up at full
  speed. Whose the long work was is only asked where a page cannot answer for 200 ms or more, and is given as shares.
- **Every movement counts.** Chrome's `hadRecentInput` is no reason to leave one out: it is also set for half a second after
  the page got a phone's size.
- **Files from other sites come as they come.** Only the app's own server is behind the slow line.
- **Long work is counted for five seconds after the first text.** What a page does later is its use. A page that plays
  a film never rests.

## Which pages

Each route without parameters. A route with parameters is opened through the first link to one that an opened page has.
Twelve pages at most, and the rest is named. `auwla check /one /two` opens those and no others.

## Tests

`check/check.test.ts` has the parts without a browser. `packages/vite/tests/check.test.ts` runs the command on a small
app with mistakes in it, in a real browser.
