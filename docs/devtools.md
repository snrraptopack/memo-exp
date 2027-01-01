# Devtools

The devtools are a small card on your own page while you develop. They answer two
questions: **which code made this part**, and **what happened when I clicked that**.
Then they copy the answer as a report, which you paste to your coding agent or into an
issue.

## Turn them on

Install the package:

```bash
npm install --save-dev @auwla/devtools
```

Start it in the file that starts your app:

```ts
// src/main.ts
import { startDevtools } from '@auwla/devtools';

if (import.meta.env.DEV) startDevtools();
```

`import.meta.env.DEV` is true only while you develop, so nothing of the devtools goes
into your built app.

Open your app and press the "Devtools" button in the corner, or `Alt A`. You can drag
the card to another corner.

## Select a part

Press `V`, or "Select", and click a part of the page. Your app does not see that click.
Click the next part, and the one after it: selecting stays on until you press `V`
again. Then the page has its clicks back.

For the part you clicked, the card shows:

- **Where it is written**: the component, its file and its line. Click one to open it in
  your editor.
- **What it shows**: each value that the part reads, what it is now, and where it comes
  from. `row todo.text ← todos` is the text of one item of the list `todos`.
- **What the component holds**: its state, its derived values and its data, with the
  values they have now.
- **What can change it**: the buttons, fields and forms on the page that change what it
  shows. Point at one to see it on the page. "Do it" uses it for you.

"Around" goes to the element around the part, and "Inside" goes back. `Alt ↑` and
`Alt ↓` do the same.

## Observe what happens

Press `O`, or "Observe", and use the page as you always do. Each thing you do is listed
with all that followed from it:

```
click on <button> "Add"
  update   addNote({ text: "Milk" })  200 · 12 ms
  live     getNotes got the new notes
  state    text "Milk" → ""
  page     <li> added "Milk"
```

Read it from top to bottom: what you did, what the server was asked and what it
answered, which state changed and how, and what the page shows differently. Errors are
listed with the click that caused them. Click the first line of an entry to see its
changes on the page, and use `←` and `→` to go through the entries.

Press `O` again to stop. The list stays until you clear it.

The "Server" tab lists every call your page made, also while you don't observe.

## Send it to your agent

An agent does its best work when it knows the place, the values and what you want. Say
you want finished todos crossed out:

1. Press `V` and click the todo.
2. Write "Cross it out once it is done" in the box.
3. Press `C`, or "Copy for your agent", and paste it to your agent.

The agent gets this:

```
# From the Auwla devtools

Page: http://localhost:3000/ (window 1300 × 850)

## <li> "Buy milk" in Todos

**What I want:** Cross it out once it is done

- Component: Todos, `src/Todos.auwla:4`, inside App `src/App.auwla:3`
- Element: `<li class="done">Buy milk</li>`
- Shows:
  - class of <li>: "done" from `todo.done` (row ← todos), `src/Todos.auwla:14`
- Todos holds:
  - `todos` (state, line 5): [{ id: 1, text: "Buy milk", done: true }]
```

To ask for several things at once, write a note to one part, then click the next. A part
with a note stays in the report. What you observed goes into the report too, so for
something that goes wrong, observe it once and press `C`.

## What goes into a report

A report holds values of your running app, so look at it before you send it to someone.
Long lists and long texts are cut short. A value whose name says that it is secret, such
as `password`, `token` or `apiKey`, is shown as `(hidden)`, and so is what is typed in a
password field.

The devtools send nothing anywhere. A report only goes where you paste it.

## Keys

| Key | What it does |
| --- | --- |
| `Alt A` | turns the devtools on and off |
| `V` | starts and stops selecting |
| `O` | starts and stops observing |
| `C` | copies the report |
| `P` | shows or hides the panel |
| `Alt ↑`, `Alt ↓` | the element around the part, and back inside |
| `←`, `→` | the entry before and after, in "Observed" |
| `Esc` | one step back, and in the end off |

While you type in a field, the letters are yours.
