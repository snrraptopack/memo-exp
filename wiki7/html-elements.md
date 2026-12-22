# Writing HTML tags for the native target

**Status: an idea, not started.** The universal components and the missing language features come first.
This page keeps the plan until then.

## The idea

Today an app for the phone is written with `<View>` and `<Text>`, which are a `<div>` and a `<span>` in a
browser. The idea is to write the web's own tags instead, and have the native build give each one its
native element:

```auwla
<main>
  <h1>"Rooms"</h1>
  <button onClick={open}>"Open"</button>
</main>
```

It has two gains:

- **The web keeps its meaning.** A `<button>`, a `<nav>` and an `<h1>` tell a browser and a screen reader
  what they are. A `<div>` says nothing.
- **An app that exists already is easier to bring to the phone.** Its markup stays as it is.

The web build would not change at all: the tags are already what a browser wants.

## Which tag becomes what

| Tags | Native element |
| --- | --- |
| `div`, `section`, `article`, `main`, `nav`, `header`, `footer`, `aside`, `form`, `ul`, `ol`, `li` | what `View` is |
| `p`, `h1` to `h6`, `span`, `strong`, `em`, `small`, `label` | what `Text` is |
| `button` | what `View` is, with the role `button` |
| `a` | the link the native target has already |
| `input`, `textarea` | what `TextInput` and `TextArea` are |
| `img` | what `Image` is |

A tag's meaning goes to the phone's screen reader through the roles in `lynx/accessibility.ts`: a
`<button>` is a button, an `<h1>` a heading.

`View`, `Text` and the others keep working. `ScrollView` stays needed: `overflow: auto` does not scroll
on Lynx.

## What has to be solved first

- **Text straight inside a box.** `<div>"Hi"</div>` is normal HTML, but a native view cannot hold text.
  The build has to put a text element around it.
- **Styles that name a tag.** Lynx has no `p { … }` for these tags. The build would rewrite it to a class,
  as it does for a component's scope.
- **What a browser gives for free.** Headings have a size, paragraphs a margin, `span`s stand side by side
  in a line. A native view has none of this, so either the native page gets the same first styles, or the
  app says them itself.
- **Fields.** HTML uses `onInput` and `event.currentTarget.value`, where `TextInput` has `onChangeText`. A
  `<form>` sends itself on Enter. Both have to work on the phone.
- **Tags with no native match:** `select`, `table`, `svg`, `video`, and `input` as a checkbox, radio or
  file. The build has to stop with a message that names the tag and says what to use. It must never leave
  one out in silence.

## The order to build it in

1. The boxes and texts, with text straight inside a box.
2. `button`, `a`, `img` and the headings, with their roles.
3. Styles that name a tag, and the first styles.
4. Fields and forms.
5. A real web app, brought to the phone, to find what is missing.
