# Two-Way Form Bindings (`bind`)

Version: **0.1-draft**, revision **15**.

## Syntax (`G-BIND`)

A `bind` attribute may appear on `<input>`, `<textarea>`, and `<select>` opening tags:

```auwla
<input bind=name />
<input type="checkbox" bind={todo.done} />
<input type="radio" value="pro" bind=(plan) />
<input type="number" bind=age />
<input type="range" bind=volume />
<textarea bind=bio />
<select bind=country>...</select>
<select multiple bind=tags>...</select>
```

- `bind=ident`, `bind={target}`, and `bind=(target)` are all accepted.
- The target MUST be a writable assignment target (`Identifier` or non-optional `MemberExpression` such as `todo.done` or `items[i].name`). Non-assignable expressions (`bind="str"`, `bind={count + 1}`, `bind={a?.b}`, bare `bind`) report `JPX1020`.
- Only one `bind` attribute may appear per element (`JPX1020`).

## Element auto-selection (`S-BIND-ELEMENT`)

`bind` compiles purely to ordinary JSX props and assignment expressions with **zero runtime imports** (and no separate runtime package):

| Element | Read prop | Event | Write assignment | Type |
| --- | --- | --- | --- | --- |
| `<input>` (text / default / email / password / search / dynamic `type={k}`) | `value={target}` | `input` | `target = e.currentTarget.value` | `string` |
| `<textarea>` | `value={target}` | `input` | `target = e.currentTarget.value` | `string` |
| `<input type="checkbox">` | `checked={target}` | `change` | `target = e.currentTarget.checked` | `boolean` |
| `<input type="radio" value={v}>` | `checked={target === v}` | `change` | `if (e.currentTarget.checked) target = v` | matches `v` |
| `<input type="number">` | `value={Number.isNaN(target) ? "" : target}` | `input` | `target = e.currentTarget.valueAsNumber` | `number` |
| `<input type="range">` | `value={target}` | `input` | `target = e.currentTarget.valueAsNumber` | `number` |
| `<select>` | `value={target}` | `change` | `target = e.currentTarget.value` | `string` |
| `<select multiple>` | `value={target}` | `change` | `target = Array.from(e.currentTarget.selectedOptions, (o) => o.value)` | `string[]` |

### Edge-case rules

1. **Dynamic `type={kind}` on `<input>`:** When `type` is not a string literal (`type="number"` or `type={'number'}`), `bind` treats the input as a text `value` (`string`) binding.
2. **`<input type="number">` empty input:** Clearing the input assigns `NaN` (matching `HTMLInputElement.valueAsNumber`), while the read prop evaluates the target once and renders `""` instead of `"NaN"` so `let age = 25` (`number`) type-checks cleanly and remains clearable. The box is left as typed while it already means the state's number (`1.0` on the way to `1.07`, `1e5`), and while it holds no number yet (`-`) and has the focus (`setNumberValue`).
3. **`<input type="radio">`:** Requires a `value` attribute (`JPX1022`). Keeps the authored `value` attribute in place and assigns the exact `value` expression (preserving literal union types such as `'free' | 'pro'`).
4. **`<select>` and `<select multiple>`:** `<select value={...}>` applies after `<option>` children mount (supporting dynamic `for` option lists) and `setSelectValue` accepts `readonly string[]` for `<select multiple>`. The value is selected again when it or the options changed, and only then: another update leaves the user's choice alone.
5. **`<input type="file">`:** Rejected with `JPX1021` because file inputs are read-only in browsers; use `@change={files = $event.currentTarget.files}`.
6. **Unsupported elements (`<div>`, `<button>`, components):** Rejected with `JPX1021` (reserving `bind:prop` for any future multi-prop component bindings). Components are an idea on hold: [bind-on-components.md](../../open-work.md).
7. **Conflicting attributes:** Explicit `value` on text/number/range/select or explicit `checked` on checkbox/radio alongside `bind` reports `JPX1022`.

## Ordering with `@event` and `onInput`/`onChange` (`S-BIND-ORDER`)

Per `wiki/language/README.md` §6.3, `bind` ALWAYS updates its target **before** any authored handler for the same event runs — regardless of attribute order:

- `<input bind=query @input={log(query)} />` and `<input @input={log(query)} bind=query />` merge into a single inline `onInput` with `query = ...` first (zero runtime imports).
- `<input bind=query @input.debounce(300)={search(query)} />` and `<input @input.throttle(300)={search(query)} bind=query />` register `bind`'s listener first in the element's `ref` pipeline so `query` is always updated before the modifier chain runs.
- `<input bind=query onInput={handleInput} />` merges `query = ...` before `handleInput` in `onInput`.

## TypeScript checking & editor tooling

Because `bind` lowers to both a read prop and an ordinary assignment (`target = ...`), TypeScript 7.1 automatically enforces:
- writability (rejecting `const` bindings and `readonly` properties),
- type compatibility (rejecting e.g. `boolean` on text `<input>` or `string` on `type="checkbox"` / `type="number"`),
- LSP rename and hover on the bound target.

The shared editor module (`@auwla/jsx-plus/editor/events`, wired into `packages/editor-vscode`) provides context-aware `bind` attribute completion and hover docs on `<input>`, `<textarea>`, and `<select>`.

## Early errors (`D-BIND`)

| Code | Condition |
| --- | --- |
| JPX1020 | Invalid `bind` target: missing target, quoted string, non-assignable expression, or duplicate `bind` on one element |
| JPX1021 | `bind` used on an unsupported element (anything other than `<input>`, `<textarea>`, `<select>`, or `<input type="file">`) |
| JPX1022 | Missing `value` on `<input type="radio" bind=…>`, or conflicting `value`/`checked` attribute alongside `bind` |
