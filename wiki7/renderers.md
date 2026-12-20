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

The proposed build resolves the target once from project settings. The editor
and build should use the same [component definitions](elements.md). A built-in `<View>` has
the same meaning across platforms, so its spelling cannot tell the build
which platform to choose.

| Application | Renderer to explore | Host responsibilities |
| --- | --- | --- |
| Web | Existing browser renderer | Browser document, history and focus |
| Android or iOS | Lynx | Mobile lifecycle, navigation and device access |
| Desktop | Lynx | Windows and menus, potentially through Lynxtron |

Keep the Lynx dependency inside the Lynx integration. A web app should build
without any mobile or desktop packages installed. Shared code should be able
to use a text label without importing a browser node, a native view or a
window API. A platform-specific feature can live behind an ordinary component.

## How to test the separation

For the counter, let the renderer report one activation to Auwla. Auwla
updates the count and its derived value. The renderer applies the changed
labels and disabled state. When the counter leaves the screen, an event
from its old control must have no effect.

Use this interaction to discover the smallest useful boundary. A second
renderer should be able to implement it without changing how Auwla tracks
state. Leave packaging, thread coordination, layout queries and native
handles to the integration until a shared feature needs them.

The [existing output notes](../wiki/compiler/output.md) describe today's web
path. [Vue Lynx](https://vue.lynxjs.org/guide/introduction) and the
[Lynxtron announcement](https://lynxjs.org/next/blog/lynxtron) are references
for evaluating a separate renderer and desktop host.
