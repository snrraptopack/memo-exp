# Renderer boundaries

The [counter](elements.md) should be usable without knowing whether a tap
arrives through Lynx or a click arrives through the browser.

| Owner | Responsibility |
| --- | --- |
| Universal components | Names, public types and observable behavior such as one activation per press. |
| Auwla | Existing state, derived values, effects, component ownership and cleanup timing. |
| Renderer | Create and update elements, translate events, handle focus and release listeners when the owner leaves. |
| App host | Windows, navigation, permissions and device services. |

## Target selection

An app opts in to the universal components in its build configuration.

```ts
auwla({
  clientEntry: 'main.ts',
  universal: true,
});
```

`universal: true` loads `@auwla/universal` from the project. The browser build
gets the web component definitions, and `auwla build` also writes the app's
Lynx bundle ([native target](lynx.md#use-it-in-an-app)). The editor and build
use the same web component definitions. A built-in `<View>` has the same
meaning across platforms. The build configuration supplies the target.

## Prototype files

| File | Responsibility |
| --- | --- |
| [components.ts](../packages/universal/src/language/components.ts) | The built-in names every renderer implements. |
| [resolve.ts](../packages/universal/src/resolve.ts) | Find built-in tags using the existing JSX binding analysis. |
| [language.ts](../packages/universal/src/language/language.ts) | Normalize `.auwla` with the built-ins as styled host components and add the selected definitions, each given its module's scope attributes. |
| [edits.ts](../packages/universal/src/language/edits.ts) | Keep source offsets through tag replacements. |
| [web.ts](../packages/universal/src/web.ts) | Define the browser components as ordinary TSX and opt in to them. |
| [native.ts](../packages/universal/src/native.ts) | Lowercase the built-in tags for a native renderer, which creates their elements itself. |
| [lowercase.ts](../packages/universal/src/language/lowercase.ts) | Lowercase bare, unbound tags of given names, keeping every offset: the native built-ins, and a `<head>`'s `Menu` and `MenuItem` in every build. |
| [storage.ts](../packages/universal/src/storage.ts) | `storage`, over `localStorage` in a browser or a backend the renderer installs (`setStorageBackend`). |
| [vite.ts](../packages/universal/src/vite.ts) | What `@auwla/vite` loads for `universal: true`: the web language and the native build. |
| [native-build.ts](../packages/universal/src/build/native-build.ts) | Build the app's Lynx bundle from its client entry. |
| [lynx-css.ts](../packages/universal/src/css/lynx-css.ts) | Rewrite a module's scoped CSS for Lynx. |
| [cli.ts](../packages/universal/src/cli.ts) | `auwla desktop` and `auwla phone`, which Auwla's command line hands to this package. |
| [android.ts](../packages/universal/src/android/android.ts) | `auwla android`: build the app as an Android app, and open it on a phone. |
| [run-app.ts](../packages/universal/src/commands/run-app.ts) | What those commands share: build the app and start its server. |
| [lynxtron.ts](../packages/universal/src/desktop/lynxtron.ts) | Find Lynxtron's command line in the project. |
| [checking.ts](../packages/universal/src/language/checking.ts) | Insert the same definitions into the TypeScript view and preserve authored spans. |
| [mapper.ts](../packages/universal/src/mapper.ts) | Connect the universal checking projection to JSX+'s mapper transport. |

The definitions emit into the module that uses them. This makes the
prototype usable through the existing compiler today, with no extra
browser package import. Definitions used in several files can be emitted
more than once. Measure that cost before choosing how to share them.

## Hosts to explore

| Application | Renderer to explore | Host responsibilities |
| --- | --- | --- |
| Web | Existing browser renderer | Browser document, history and focus |
| Android or iOS | Lynx | Mobile lifecycle, navigation and device access |
| Desktop | Lynx | Windows and menus, potentially through Lynxtron |

Keep the Lynx dependency inside the Lynx integration. A web app should build
without any mobile or desktop packages installed. Shared code should be able
to use a text label without importing a browser node, a native view or a
window API. A platform-specific feature can live behind an ordinary component.

The page head is shared the same way. A component's `<head>` works out its
winning tags in the runtime on every target. A browser copies them into
`document.head`; a renderer with no document head receives them through a
head target (`setHeadTarget`, `wiki/compiler/head.md`) and shows what its host
supports. The Lynx desktop host shows the title as the window's title, and
the head's window menus (`showMenus`) as its menu bar.

## How to test the separation

For the counter, let the renderer report one activation to Auwla. Auwla
updates the count and its derived value. The renderer applies the changed
labels and disabled state. When the counter leaves the screen, an event
from its old control must have no effect.

Use this interaction to discover the smallest useful boundary. A second
renderer should be able to implement it without changing how Auwla tracks
state. Leave packaging, thread coordination, layout queries and native
handles to the integration until a shared feature needs them.

The [existing output notes](../wiki/compiler/output.md) describe the web
path. The [native target](lynx.md) consumes the compiled template,
text writes and event sites through a small native adapter.
[Vue Lynx](https://vue.lynxjs.org/guide/introduction) and the
[Lynxtron announcement](https://lynxjs.org/next/blog/lynxtron) are references
for evaluating a separate renderer and desktop host.
