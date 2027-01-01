/**
 * Every `.auwla` markup error, in the compiler's shape (`Explanation`): what is wrong, naming the
 * author's code; why it isn't allowed; how to fix it, with a short before and after when the fix is
 * code; and the code, a heading in the errors reference. The reader that finds a mistake gives its
 * place. Codes and ranges are in `wiki/language/spec/diagnostics.md`; the wording is not pinned there.
 */
import { compilerBug, type Explanation } from '@auwla/compiler/analysis';

/** `<>` for a fragment, whose name is empty. */
function tag(name: string): string {
  return `<${name}>`;
}

/** The TypeScript around the markup, read after the markup is lowered, has a mistake (AW-T001). */
export function hostMistake(what: string, why: string, fix: string, example?: Explanation['example']): Explanation {
  return { what, why, fix, ...(example === undefined ? {} : { example }), code: 'AW-T001' };
}

export const MESSAGES = {
  // Opening tags, read with the host's tokens (AW-T001: the same mistake as in a `.tsx` file).
  notAnElement: (): Explanation => hostMistake(
    'Markup was expected here, but this isn\'t a tag',
    'The reader was sent here to read an element or fragment, which starts with `<`.',
    'Start the markup with a tag, such as `<div>` or `<>`.',
  ),
  incompleteOpeningTag: (name: string): Explanation => hostMistake(
    `The opening tag ${tag(name)} has no \`>\``,
    'An opening tag ends at its `>` (or `/>` when it has no children), and everything until then is read as its attributes.',
    `Close the tag with \`>\`, or with \`/>\` if ${tag(name)} has no children.`,
    { before: `<${name} class="card"`, after: `<${name} class="card">` },
  ),
  unclosedAttributeBrace: (): Explanation => hostMistake(
    'This `{` in an attribute value has no matching `}`',
    'An attribute value in braces runs to its `}`, so without one the rest of the file would be read as the value.',
    'Add the `}` after the value.',
    { before: '<input value={name />', after: '<input value={name} />' },
  ),

  // Attribute values.
  missingAttributeValue: (): Explanation => ({
    what: 'This attribute has `=` but no value',
    why: 'After `=` an attribute needs its value; with nothing there, `=>` would be read as an arrow and the tag would run on.',
    fix: 'Write the value after `=`, or remove the `=` for an attribute that is simply present.',
    example: { before: '<input value=>', after: '<input value={name}>' },
    code: 'JPX1009',
  }),
  undelimitedValue: (value: string): Explanation => ({
    what: `The attribute value \`${value}\` isn't a single name, and it has no quotes, (…) or {…} around it`,
    why: 'A value without quotes, (…) or {…} ends at the next space or `>`, so only a single name, such as a variable, can be written that way.',
    fix: 'Wrap the value in {…} or (…).',
    example: { before: 'value=count + 1', after: 'value={count + 1}' },
    code: 'JPX1009',
  }),
  unmatchedAttributeParen: (): Explanation => ({
    what: 'This `(` starts an attribute value but has no matching `)`',
    why: 'An attribute value in (…) runs to its matching `)`, so without one the rest of the tag would be read as the value.',
    fix: 'Add the `)` after the value.',
    example: { before: 'onClick=(() => save()', after: 'onClick=(() => save())' },
    code: 'JPX1008',
  }),
  unterminatedAttributeString: (): Explanation => ({
    what: 'A string or template in this attribute value is never closed',
    why: 'A string runs to its closing quote, so without one the rest of the file would be read as part of it.',
    fix: 'Add the closing quote or backtick.',
    example: { before: 'title=(\'Hello)', after: 'title=(\'Hello\')' },
    code: 'JPX1003',
  }),
  bareCount: (inside: string): Explanation => ({
    what: `\`{${inside}}\` in this attribute string inserts the number ${inside}`,
    why: 'In a quoted attribute, `{…}` inserts a value, so a pattern such as `\\d{3}` would lose its braces and become `\\d3`.',
    fix: `For literal braces write \`\\{${inside}}\`, or pass the whole value in braces.`,
    example: { before: `pattern="\\d{${inside}}"`, after: `pattern={"\\\\d{${inside}}"}` },
    code: 'JPX1014',
  }),

  // Quoted text and its `{…}` values.
  emptyInterpolation: (): Explanation => ({
    what: '`{}` in quoted text has nothing inside',
    why: 'In quoted text, `{…}` inserts the value written inside it, and there is none.',
    fix: 'Put a value inside, or write `\\{` for a literal brace.',
    example: { before: '"Total: {}"', after: '"Total: {total}"' },
    code: 'JPX1013',
  }),
  unclosedInterpolation: (): Explanation => ({
    what: 'This `{` in quoted text has no matching `}`',
    why: 'In quoted text, `{` starts an inserted value that runs to its `}`.',
    fix: 'Close the value with `}`, or write `\\{` for a literal brace.',
    example: { before: '"Hello {name"', after: '"Hello {name}"' },
    code: 'JPX1012',
  }),
  notOneExpression: (): Explanation => ({
    what: 'The `{…}` in this quoted text isn\'t one expression',
    why: 'In quoted text, `{…}` inserts one value, so what is inside has to be a single expression.',
    fix: 'Write one expression inside the braces, or write `\\{` for a literal brace.',
    example: { before: '"{first last}"', after: '"{first} {last}"' },
    code: 'JPX1014',
  }),
  unterminatedChildString: (): Explanation => ({
    what: 'This quoted text is never closed',
    why: 'Quoted text runs to its closing quote, so without one the rest of the file would be read as text.',
    fix: 'Add the closing quote or backtick.',
    example: { before: '<p>"Hello</p>', after: '<p>"Hello"</p>' },
    code: 'JPX1003',
  }),

  // Element bodies.
  incompleteClosingTag: (name: string): Explanation => ({
    what: `This closing tag has no \`>\`; ${tag(name)} is still open`,
    why: 'A closing tag ends at its `>`, and the nearest open element is the one it closes.',
    fix: `Write \`</${name}>\` to close ${tag(name)}.`,
    code: 'JPX1001',
  }),
  mismatchedClosingTag: (found: string, name: string): Explanation => ({
    what: `\`</${found}>\` closes ${tag(name)}, which has a different name`,
    why: 'A closing tag closes the nearest open element, so its name has to match that element\'s.',
    fix: `Write \`</${name}>\` here, or add the missing \`<${found}>\` opening tag earlier.`,
    example: { before: `<${name}>…</${found}>`, after: `<${name}>…</${name}>` },
    code: 'JPX1001',
  }),
  unclosedElement: (name: string): Explanation => ({
    what: `${tag(name)} is never closed`,
    why: `The file ends while ${tag(name)} is still open, so the reader can't tell where its children end.`,
    fix: `Add \`</${name}>\` after its last child, or write it as \`<${name} />\` if it has none.`,
    example: { before: `<${name}>\n  "Hello"`, after: `<${name}>\n  "Hello"\n</${name}>` },
    code: 'JPX1002',
  }),
  unclosedBlock: (): Explanation => ({
    what: 'This `{` of an `if` or `for` block in markup is never closed',
    why: 'The block\'s children run to its `}`, so without one the reader can\'t tell where they end.',
    fix: 'Add the `}` after the block\'s last child.',
    example: { before: 'if (open) {\n  <Menu />\n</nav>', after: 'if (open) {\n  <Menu />\n}\n</nav>' },
    code: 'JPX1007',
  }),
  unclosedHeader: (): Explanation => ({
    what: 'The `(` of this `if` or `for` in markup has no matching `)`',
    why: 'The condition or loop runs to its `)`, so without one the children would be read as part of it.',
    fix: 'Add the `)` before the block\'s `{`.',
    example: { before: 'if (items.length > 0 {', after: 'if (items.length > 0) {' },
    code: 'JPX1011',
  }),
  blockBodyRequired: (owner: 'if' | 'for'): Explanation => ({
    what: `This \`${owner}\` in markup has children without \`{ }\` around them`,
    why: `In markup, an \`${owner}\`'s children are read as children only inside its \`{ }\`.`,
    fix: 'Put the children in braces.',
    example: owner === 'if'
      ? { before: 'if (open) <Menu />', after: 'if (open) { <Menu /> }' }
      : { before: 'for (const item of items) <li>{item}</li>', after: 'for (const item of items) { <li>{item}</li> }' },
    code: 'JPX1006',
  }),
  childLoop: (): Explanation => ({
    what: 'This `for` in markup isn\'t written `for (const item of items)`',
    why: 'A `for` in markup repeats its children once for each item of a list, so it reads the list with `const … of`.',
    fix: 'Write it as `for (const item of items) { … }`. For a range of numbers, loop over an array of them.',
    example: { before: 'for (let i = 0; i < 3; i++) { <li>{i}</li> }', after: 'for (const i of [0, 1, 2]) { <li>{i}</li> }' },
    code: 'JPX1010',
  }),
  incompleteChild: (): Explanation => ({
    what: 'The expression before this point is unfinished when the element ends',
    why: 'Each child expression has to be complete before the closing tag or `}` that ends the body.',
    fix: 'Finish the expression, or remove its unfinished part.',
    example: { before: '<p>{count +}</p>', after: '<p>{count + 1}</p>' },
    code: 'JPX1004',
  }),
  commaBetweenChildren: (): Explanation => ({
    what: 'A comma separates these children',
    why: 'Children are separated by spaces or new lines; a comma between them makes one comma expression, which shows only its last value.',
    fix: 'Remove the comma, put it inside quoted text ("a, b"), or wrap a comma expression in (…).',
    example: { before: '<p>first, second</p>', after: '<p>first second</p>' },
    code: 'JPX1005',
  }),
  siblingSeparator: (): Explanation => ({
    what: 'This tag is written directly after a value, with no space before its `<`',
    why: 'Written directly after a value, `<` is read as a less-than comparison, not as the start of a tag.',
    fix: 'Put a space before the tag.',
    example: { before: '<p>count<span>"items"</span></p>', after: '<p>count <span>"items"</span></p>' },
    code: 'JPX1005',
  }),
  childSyntax: (message: string): Explanation => ({
    what: `This child isn't valid: ${message.charAt(0).toLowerCase()}${message.slice(1).replace(/\.$/, '')}`,
    why: 'A child is markup, quoted text or an expression, and this one could not be read as any of them.',
    fix: 'Correct the marked spot; an unclosed bracket or tag above it is a common cause.',
    code: 'JPX1005',
  }),

  // Statements in markup (G-DECLARE).
  declarationOutsideBlock: (name: string): Explanation => ({
    what: `${name} is declared directly in markup`,
    why: 'In markup, a value is declared inside a `for` or `if` block, where it belongs to the children it repeats or chooses.',
    fix: 'Declare it before the `return`, or inside the `for` or `if` block that uses it.',
    example: { before: '<ul>\n  const total = items.length\n</ul>', after: 'const total = items.length;\nreturn <ul>…</ul>;' },
    code: 'JPX1015',
  }),
  stateInBlock: (name: string): Explanation => ({
    what: `${name} is declared in markup, where a value is a \`const\``,
    why: 'A value declared in markup is worked out again from what it reads, so it can\'t be changed, and state there would be lost.',
    fix: 'Use `const` for a value worked out from others. Declare state before the `return`.',
    example: { before: 'for (const item of items) {\n  let open = false\n  …\n}', after: 'for (const item of items) {\n  const label = item.name\n  …\n}' },
    code: 'JPX1015',
  }),
  jumpInMarkup: (word: string): Explanation => ({
    what: `\`${word}\` is used in markup`,
    why: 'In markup, a `for` repeats children and an `if` chooses them; there is no loop or function there to leave.',
    fix: 'Filter the list before the `return`, or choose with `if`/`else`.',
    example: { before: 'for (const item of items) {\n  if (item.hidden) continue\n  <li>{item.name}</li>\n}', after: 'for (const item of items.filter((item) => !item.hidden)) {\n  <li>{item.name}</li>\n}' },
    code: 'JPX1015',
  }),
  statementAsChild: (): Explanation => ({
    what: 'This statement is written where a child is expected',
    why: 'A child is markup, quoted text or an expression; statements run before the `return`.',
    fix: 'Move the statement before the `return`, or write the child as an expression.',
    code: 'JPX1015',
  }),

  // Event attributes and modifiers (`@event`, G-EVENT / D-EVENT).
  missingEventName: (): Explanation => ({
    what: '`@` has no event name after it',
    why: 'An event attribute starts with `@` followed immediately by the event name, such as `@click` or `@keydown`.',
    fix: 'Write the event name directly after `@`.',
    example: { before: '<button @={save()}>"Save"</button>', after: '<button @click={save()}>"Save"</button>' },
    code: 'JPX1016',
  }),
  missingModifierName: (): Explanation => ({
    what: '`.` in this event attribute has no modifier name after it',
    why: 'Each `.` starts a modifier name such as `.prevent`, `.enter`, or `.debounce(300)`.',
    fix: 'Write a modifier name after `.`, or remove the trailing `.`.',
    example: { before: '<button @click.={save()}>"Save"</button>', after: '<button @click.prevent={save()}>"Save"</button>' },
    code: 'JPX1016',
  }),
  unclosedModifierArgs: (modifier: string): Explanation => ({
    what: `The \`(\` of \`.${modifier}(…)\` has no matching \`)\``,
    why: 'A modifier argument list runs to its matching `)`, so without one the rest of the tag cannot be read.',
    fix: 'Close the modifier arguments with `)`.',
    example: { before: `<input @input.${modifier}(300={search()} />`, after: `<input @input.${modifier}(300)={search()} />` },
    code: 'JPX1016',
  }),
  eventMissingHandlerOrModifier: (eventName: string): Explanation => ({
    what: `\`@${eventName}\` has no handler and no modifiers`,
    why: 'An event attribute needs a handler (`={...}`, `=(...)`, or `=fn`) or at least one modifier such as `.prevent`.',
    fix: `Add a handler after \`@${eventName}=\`, or add a modifier like \`@${eventName}.prevent\`.`,
    example: { before: `<button @${eventName}>"Go"</button>`, after: `<button @${eventName}={run()}>"Go"</button>` },
    code: 'JPX1016',
  }),
  eventStringHandler: (eventName: string): Explanation => ({
    what: `\`@${eventName}\` takes a handler expression, not a quoted string`,
    why: 'In `.auwla`, event handlers are real JavaScript expressions inside `{…}` or `(…)`, or a function name.',
    fix: 'Replace the quotes with `{…}` or `(…)`.',
    example: { before: `<button @${eventName}="count++">"Add"</button>`, after: `<button @${eventName}={count++}>"Add"</button>` },
    code: 'JPX1016',
  }),
  modifierUnexpectedArgs: (modifier: string): Explanation => ({
    what: `Modifier \`.${modifier}\` does not take arguments`,
    why: `\`.${modifier}\` is a flag modifier with fixed behavior and accepts no \`(…)\` arguments.`,
    fix: `Remove the parentheses after \`.${modifier}\`.`,
    example: { before: `@click.${modifier}(true)={run()}`, after: `@click.${modifier}={run()}` },
    code: 'JPX1016',
  }),
  modifierMissingArgs: (modifier: string): Explanation => ({
    what: `Modifier \`.${modifier}\` requires at least one argument`,
    why: `\`.${modifier}(…)\` cannot run without its target argument.`,
    fix: `Pass the required argument inside \`.${modifier}(…)\`.`,
    example: {
      before: `@click.${modifier}={run()}`,
      after: modifier === 'sel' || modifier === 'closest'
        ? `@click.${modifier}(".item")={run()}`
        : modifier === 'emit'
          ? `@click.${modifier}("saved")={run()}`
          : modifier === 'flag'
            ? `@click.${modifier}("saving")={run()}`
            : `@keydown.${modifier}("s")={run()}`,
    },
    code: 'JPX1016',
  }),
  duplicateComponentEvent: (eventName: string, propName: string, tagName: string): Explanation => ({
    what: `\`@${eventName}\` duplicates \`${propName}\` on component \`<${tagName}>\``,
    why: `On a component tag, \`@${eventName}\` lowers to the \`${propName}\` prop, and a component can only receive one \`${propName}\` callback.`,
    fix: `Combine the handlers into a single \`@${eventName}\` or \`${propName}\` prop on \`<${tagName}>\`.`,
    example: { before: `<${tagName} ${propName}={a} @${eventName}={b()} />`, after: `<${tagName} @${eventName}={(e) => { a(e); b(); }} />` },
    code: 'JPX1016',
  }),
  modifierAwait: (modifier: string): Explanation => ({
    what: `\`.${modifier}(…)\` cannot \`await\``,
    why: 'Modifiers decide while the event is being handled, and a promise answers only later.',
    fix: 'Await inside the handler instead.',
    example: { before: '@click.if(await allowed())={save()}', after: '@click={if (await allowed()) save()}' },
    code: 'JPX1016',
  }),
  ifModifierNeedsCondition: (): Explanation => ({
    what: '`.if(…)` needs a single condition expression',
    why: '`.if(condition)` decides at event time whether to continue the event chain.',
    fix: 'Pass one condition expression inside `.if(…)`.',
    example: { before: '@click.if()={save()}', after: '@click.if(enabled)={save()}' },
    code: 'JPX1016',
  }),
  passiveWithPrevent: (): Explanation => ({
    what: '`.passive` and `.prevent` cannot be used together on the same event',
    why: 'A passive listener tells the browser it will never call `preventDefault()`, so `.prevent` would be ignored.',
    fix: 'Remove `.passive` if you need to prevent the default action, or remove `.prevent` to keep the listener passive.',
    example: { before: '<div @wheel.passive.prevent={scroll()}>', after: '<div @wheel.prevent={scroll()}>' },
    code: 'JPX1017',
  }),
  dispatchAfterTiming: (dispatchModifier: string, timingModifier: string): Explanation => ({
    what: `\`.${dispatchModifier}\` cannot come after \`.${timingModifier}\``,
    why: `Native event dispatch has already finished when \`.${timingModifier}\` fires later, so \`.${dispatchModifier}\` would have no effect there.`,
    fix: `Place \`.${dispatchModifier}\` before \`.${timingModifier}\` so it runs during dispatch.`,
    example: {
      before: `@submit.${timingModifier}(300).${dispatchModifier}={save()}`,
      after: `@submit.${dispatchModifier}.${timingModifier}(300)={save()}`,
    },
    code: 'JPX1018',
  }),
  domModifierOnComponent: (modifier: string, tagName: string): Explanation => ({
    what: `\`.${modifier}\` cannot be used on component \`<${tagName}>\``,
    why: `\`.${modifier}\` configures a native DOM \`addEventListener\` registration, while \`<${tagName}>\` receives a callback prop.`,
    fix: `Move \`.${modifier}\` onto the HTML/SVG element inside \`${tagName}\`, or remove it from the component tag.`,
    example: { before: `<${tagName} @click.${modifier}={run()} />`, after: `<${tagName} @click={run()} />` },
    code: 'JPX1019',
  }),

  // Two-way form bindings (`bind`, Spec revision 14).
  bindMissingTarget: (): Explanation => ({
    what: '`bind` needs a writable target variable or property',
    why: '`bind` both reads from and writes back to a binding such as `bind=name` or `bind={todo.done}`.',
    fix: 'Provide a writable identifier or property after `bind=`.',
    example: { before: '<input bind />', after: '<input bind=name />' },
    code: 'JPX1020',
  }),
  bindStringTarget: (): Explanation => ({
    what: '`bind` takes a writable variable or property, not a quoted string',
    why: 'A quoted string cannot be assigned to when the user edits the form control.',
    fix: 'Pass a variable or property expression instead of quotes.',
    example: { before: '<input bind="name" />', after: '<input bind=name />' },
    code: 'JPX1020',
  }),
  bindInvalidTarget: (): Explanation => ({
    what: 'This `bind` target cannot be assigned to',
    why: '`bind` writes back using ordinary JavaScript assignment (`target = ...`), so the target must be a variable (`name`) or non-optional property (`todo.done`, `items[i].name`).',
    fix: 'Bind to a writable variable or property instead of a computed value or call.',
    example: { before: '<input bind={name.trim()} />', after: '<input bind=name />' },
    code: 'JPX1020',
  }),
  duplicateBind: (): Explanation => ({
    what: 'This element already has a `bind` attribute',
    why: 'Each HTML form control binds to one target.',
    fix: 'Remove the duplicate `bind` attribute.',
    example: { before: '<input bind=a bind=b />', after: '<input bind=a />' },
    code: 'JPX1020',
  }),
  bindUnsupportedElement: (tagName: string): Explanation => ({
    what: `\`bind\` is only supported on \`<input>\`, \`<textarea>\`, and \`<select>\`, not \`<${tagName}>\``,
    why: 'HTML form controls have a single built-in value or checked state that `bind` can read and write automatically.',
    fix: tagName === 'button'
      ? 'Use an explicit `@click` handler and conditional class instead of `bind` on `<button>`.'
      : `Pass explicit props and an \`@event\` handler on \`<${tagName}>\` instead of \`bind\`.`,
    example: tagName === 'button'
      ? { before: '<button bind=filter value="active">"Active"</button>', after: '<button @click={filter = "active"}>"Active"</button>' }
      : { before: `<${tagName} bind=value />`, after: `<input bind=value />` },
    code: 'JPX1021',
  }),
  bindUnsupportedFileInput: (): Explanation => ({
    what: '`bind` cannot be used on `<input type="file">`',
    why: 'Browsers treat file inputs as read-only for security and do not allow setting their value programmatically.',
    fix: 'Read `$event.currentTarget.files` inside a `@change` handler instead.',
    example: { before: '<input type="file" bind=files />', after: '<input type="file" @change={files = $event.currentTarget.files} />' },
    code: 'JPX1021',
  }),
  bindRadioMissingValue: (): Explanation => ({
    what: '`<input type="radio" bind=…>` needs a `value` attribute',
    why: 'A radio button checks `target === value` and assigns `target = value` when selected.',
    fix: 'Add a `value="…"` or `value={…}` attribute alongside `bind`.',
    example: { before: '<input type="radio" bind=plan />', after: '<input type="radio" value="pro" bind=plan />' },
    code: 'JPX1022',
  }),
  bindConflictingAttribute: (attrName: 'value' | 'checked'): Explanation => ({
    what: `\`${attrName}\` cannot be combined with \`bind\` on this element`,
    why: `\`bind\` already manages the element's \`${attrName}\` property, so writing \`${attrName}\` separately would overwrite or conflict with it.`,
    fix: `Remove the explicit \`${attrName}\` attribute, or remove \`bind\` and handle updates manually.`,
    example: { before: `<input ${attrName}={draft} bind=draft />`, after: '<input bind=draft />' },
    code: 'JPX1022',
  }),

  blockNotRead: (owner: string): Explanation => compilerBug(`the ${owner} block was not read before its children`),
} as const;
