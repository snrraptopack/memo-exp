/**
 * Auwla's built-in universal components. Every renderer implements all of them, so an app that
 * uses them builds for the web and for a native host without changes (`wiki7/elements.md`).
 *
 * | Name         | What the author gets                                    |
 * | ------------ | ------------------------------------------------------- |
 * | `View`       | A container.                                            |
 * | `Text`       | A label holding one string or number.                   |
 * | `TextInput`  | One line of text: `value`, `onChangeText`, `onSubmit`.  |
 * | `TextArea`   | Several lines of text, as tall as they are.             |
 * | `ScrollView` | A container whose content scrolls: `onScroll`.          |
 * | `Image`      | A picture: `src`, `alt`, `fit`, `onLoad`, `onError`.    |
 * | `Dialog`     | A layer over the whole page: `onClose`.                 |
 * | `Video`      | A film: `src`, `autoPlay`, `loop`, `muted`, `onEnded`.  |
 * | `WebView`    | A web page inside the app: `src`, `html`, `onLoad`.     |
 *
 * Each also takes `class`, which a component's `<style>` selects as it selects any element's.
 * `View`, `Text`, `ScrollView` and `Image` take the web's pointer events: `onClick`,
 * `onContextMenu` (a finger held down), `onPointerDown`, `onPointerMove`, `onPointerUp` and
 * `onPointerCancel`; and the ends of their animations: `onAnimationEnd` and `onTransitionEnd`. The
 * two text fields take `onFocus` and `onBlur`.
 *
 * Something to press is a `View` (or a `Text`) with `onClick`; `disabled` stops its events and
 * marks it `aria-disabled`, which a style selects as `[aria-disabled="true"]`.
 *
 * A `ref` on a text field or a `ScrollView` gives its element, as on the web: `focus()` and
 * `blur()` for the first, `scrollTop` and `scrollTo()` for the second.
 *
 * A link to one of the app's pages is Auwla's own `<a route-to="/notes">`, as on the web: every
 * renderer has an `a` element, which follows its `href` when pressed.
 */
export const BUILT_IN_NAMES = ['View', 'Text', 'TextInput', 'TextArea', 'ScrollView', 'Image', 'Dialog', 'Video', 'WebView'] as const;

export type BuiltInName = typeof BUILT_IN_NAMES[number];

/**
 * The built-ins written inside a `<head>`: a window menu and its items.
 *
 *     <head>
 *       <Menu label="File">
 *         <MenuItem label="New task" shortcut="CmdOrCtrl+N" onSelect={add} />
 *       </Menu>
 *     </head>
 *
 * Every build lowercases them to the `<menu>` and `<menuitem>` a `<head>` holds as window menus
 * (`wiki/compiler/head.md`). They are not shown in the page, so a `<style>` never marks them.
 * A browser leaves them out; a native window shows them in its menu bar.
 */
export const HEAD_BUILT_IN_NAMES = ['Menu', 'MenuItem'] as const;

/**
 * The scope attributes a component's `<style>` puts on its markup start with this prefix
 * (`jsx-plus/src/styles/scopes/markers.ts`). A renderer carries them to the element it makes.
 */
export const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
