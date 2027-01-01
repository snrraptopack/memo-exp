/**
 * Lowering for `bind=target` / `bind={target}` / `bind=(target)` on HTML form
 * controls (`wiki/language/spec/bind.md`).
 *
 * Auto-selects the bound property and DOM event from the element and its static
 * attributes, with zero runtime imports for standard cases:
 *
 * - `<input bind=name />` / `<textarea bind=bio />` → `value` + `input` (`string`)
 * - `<input type="checkbox" bind=done />`           → `checked` + `change` (`boolean`)
 * - `<input type="radio" value="pro" bind=plan />`  → `checked={plan === "pro"}` + `change`
 * - `<input type="number" bind=age />`              → `value` (empty on `NaN`) + `input` (`number`)
 * - `<input type="range" bind=vol />`               → `value` + `input` (`number`)
 * - `<select bind=country>`                         → `value` + `change` (`string`)
 * - `<select multiple bind=tags>`                   → `value` + `change` (`string[]`)
 *
 * Ordering guarantee (`wiki/language/spec/bind.md`): when `bind` shares an element with an
 * authored `@input`/`@change` or `onInput`/`onChange` handler, `bind` ALWAYS
 * updates the target BEFORE the authored handler runs — regardless of attribute order.
 */
import { is } from 'yuku/utils';
import type { Explanation, Repair } from '../diagnostics';
import { childExpression, hasError } from '../host';
import { MESSAGES } from '../messages';
import { assemble, generated, type Piece, type Replacement } from '../source';
import type { ParsedBindAttribute } from './parse';

export interface ExistingAttributeInfo {
  readonly attrStart: number;
  readonly attrEnd: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  /** Inner expression pieces (without outer `{...}` for expression values; literal text for string values). */
  readonly exprPieces: readonly Piece[];
  /** True when the authored attribute value was a static quoted string literal (no `{...}` interpolation). */
  readonly isStaticString: boolean;
  /** Unquoted string value when `isStaticString` is true. */
  readonly staticString?: string;
}

export interface TagBindContext {
  readonly staticType: string | null;
  readonly hasMultiple: boolean;
  readonly existingValue: ExistingAttributeInfo | null;
  readonly existingChecked: { readonly attrStart: number; readonly attrEnd: number } | null;
  readonly existingEventHandlers: ReadonlyMap<string, ExistingAttributeInfo>;
}

export type BindKind =
  | 'text'
  | 'checkbox'
  | 'radio'
  | 'number'
  | 'range'
  | 'select-single'
  | 'select-multiple';

export interface BindPlan {
  readonly attr: ParsedBindAttribute;
  readonly kind: BindKind;
  readonly readPropName: 'value' | 'checked';
  readonly eventType: 'input' | 'change';
  readonly eventPropName: 'onInput' | 'onChange';
  /** Read prop pieces (`value={...}` or `checked={...}`). */
  readonly readPropPieces: readonly Piece[];
  /** Emit the assignment statement updating the bound target from `param` (ending with `; `). */
  writeStatement(param: string): Piece[];
}

export interface PlanBindOptions {
  readonly tagName: string;
  readonly bind: ParsedBindAttribute;
  readonly tagContext: TagBindContext;
  readonly checking: boolean;
  error(explanation: Explanation, start: number, end?: number, repairs?: readonly Repair[]): never;
}

const SUPPORTED_BIND_ELEMENTS = new Set(['input', 'textarea', 'select']);

/** Determine the binding kind and validate element/companion attribute constraints. */
export function planTagBind(options: PlanBindOptions): BindPlan | null {
  const { tagName, bind, tagContext, checking } = options;

  if (!SUPPORTED_BIND_ELEMENTS.has(tagName)) {
    options.error(MESSAGES.bindUnsupportedElement(tagName), bind.start, bind.end);
  }

  let kind: BindKind;
  if (tagName === 'textarea') {
    kind = 'text';
  } else if (tagName === 'select') {
    kind = tagContext.hasMultiple ? 'select-multiple' : 'select-single';
  } else {
    // `<input>`
    const inputType = tagContext.staticType?.toLowerCase() ?? null;
    if (inputType === 'file') {
      options.error(MESSAGES.bindUnsupportedFileInput(), bind.start, bind.end);
    } else if (inputType === 'checkbox') {
      kind = 'checkbox';
    } else if (inputType === 'radio') {
      kind = 'radio';
    } else if (inputType === 'number') {
      kind = 'number';
    } else if (inputType === 'range') {
      kind = 'range';
    } else {
      // Text, email, password, search, url, tel, date, time, color, or dynamic `type={kind}`.
      kind = 'text';
    }
  }

  // Validate companion `value` / `checked` attributes.
  if (kind === 'radio') {
    if (tagContext.existingValue === null && !checking) {
      options.error(MESSAGES.bindRadioMissingValue(), bind.start, bind.end);
    }
    if (tagContext.existingChecked !== null) {
      options.error(MESSAGES.bindConflictingAttribute('checked'), tagContext.existingChecked.attrStart, tagContext.existingChecked.attrEnd);
    }
  } else if (kind === 'checkbox') {
    if (tagContext.existingChecked !== null) {
      options.error(MESSAGES.bindConflictingAttribute('checked'), tagContext.existingChecked.attrStart, tagContext.existingChecked.attrEnd);
    }
  } else {
    // text, number, range, select-single, select-multiple
    if (tagContext.existingValue !== null) {
      options.error(MESSAGES.bindConflictingAttribute('value'), tagContext.existingValue.attrStart, tagContext.existingValue.attrEnd);
    }
  }

  // Mid-typing checking-mode recovery (`<input bind= />` or `<input bind={} />`):
  // emit an anchored expression inside the read prop so TS completes in-scope variables.
  if (bind.incomplete) {
    const readPropName: 'value' | 'checked' = kind === 'checkbox' || kind === 'radio' ? 'checked' : 'value';
    const eventType: 'input' | 'change' = kind === 'checkbox' || kind === 'radio' || kind === 'select-single' || kind === 'select-multiple'
      ? 'change'
      : 'input';
    return {
      attr: bind,
      kind,
      readPropName,
      eventType,
      eventPropName: eventType === 'input' ? 'onInput' : 'onChange',
      readPropPieces: [generated(`${readPropName}={`), ...bind.targetPieces, generated('}')],
      writeStatement: () => [],
    };
  }

  const target = bind.targetPieces;

  if (kind === 'text') {
    return {
      attr: bind,
      kind,
      readPropName: 'value',
      eventType: 'input',
      eventPropName: 'onInput',
      readPropPieces: [generated('value={'), ...target, generated('}')],
      writeStatement: (param) => [...target, generated(` = ${param}.currentTarget.value; `)],
    };
  }

  if (kind === 'checkbox') {
    return {
      attr: bind,
      kind,
      readPropName: 'checked',
      eventType: 'change',
      eventPropName: 'onChange',
      readPropPieces: [generated('checked={'), ...target, generated('}')],
      writeStatement: (param) => [...target, generated(` = ${param}.currentTarget.checked; `)],
    };
  }

  if (kind === 'radio') {
    // Reuse the authored `value` expression text as generated text so its authored span
    // stays mapped exclusively on the original `value=...` attribute.
    const radioValueCode = tagContext.existingValue === null
      ? '""'
      : tagContext.existingValue.isStaticString
        ? JSON.stringify(tagContext.existingValue.staticString ?? '')
        : `(${assemble(tagContext.existingValue.exprPieces).code})`;
    return {
      attr: bind,
      kind,
      readPropName: 'checked',
      eventType: 'change',
      eventPropName: 'onChange',
      readPropPieces: [generated('checked={'), ...target, generated(` === ${radioValueCode}}`)],
      writeStatement: (param) => [
        generated(`if (${param}.currentTarget.checked) { `),
        ...target,
        generated(` = ${radioValueCode}; } `),
      ],
    };
  }

  if (kind === 'number') {
    // Evaluate the bound target once via an inline helper so clearing the box
    // (`NaN` from `valueAsNumber`) renders `""` instead of `"NaN"` while preserving
    // `number` typing and single evaluation for computed member targets.
    return {
      attr: bind,
      kind,
      readPropName: 'value',
      eventType: 'input',
      eventPropName: 'onInput',
      readPropPieces: [
        generated('value={((_$v) => typeof _$v === "number" && Number.isNaN(_$v) ? "" : _$v)('),
        ...target,
        generated(')}'),
      ],
      writeStatement: (param) => [...target, generated(` = ${param}.currentTarget.valueAsNumber; `)],
    };
  }

  if (kind === 'range') {
    return {
      attr: bind,
      kind,
      readPropName: 'value',
      eventType: 'input',
      eventPropName: 'onInput',
      readPropPieces: [generated('value={'), ...target, generated('}')],
      writeStatement: (param) => [...target, generated(` = ${param}.currentTarget.valueAsNumber; `)],
    };
  }

  if (kind === 'select-single') {
    return {
      attr: bind,
      kind,
      readPropName: 'value',
      eventType: 'change',
      eventPropName: 'onChange',
      readPropPieces: [generated('value={'), ...target, generated('}')],
      writeStatement: (param) => [...target, generated(` = ${param}.currentTarget.value; `)],
    };
  }

  // `select-multiple`
  return {
    attr: bind,
    kind,
    readPropName: 'value',
    eventType: 'change',
    eventPropName: 'onChange',
    readPropPieces: [generated('value={'), ...target, generated('}')],
    writeStatement: (param) => [
      ...target,
      generated(` = Array.from(${param}.currentTarget.options).filter((_$o) => _$o.selected).map((_$o) => _$o.value); `),
    ],
  };
}

/**
 * Emit a null-safe invocation of an authored JSX `onInput`/`onChange` handler
 * after `bind` updates its target.
 *
 * - Member expressions (`props.onInput`, `obj.handle`) use optional call `(expr)?.(_$b)`
 *   to preserve `this` binding while safely no-oping when `undefined`/`null`.
 * - Inline arrows, identifiers, and other expressions bind through a contextually
 *   typed local `const _$h: ((event: typeof _$b) => unknown) | null | undefined = ...`
 *   so unannotated arrow parameters like `(e) => ...` keep full DOM event typing.
 */
export function emitOptionalHandlerCall(exprPieces: readonly Piece[], param: string): Piece[] {
  const code = assemble(exprPieces).code;
  const parsed = childExpression(code, true);
  let node = !hasError(parsed.diagnostics) ? parsed.expression : undefined;
  while (node != null && is.ParenthesizedExpression(node)) {
    node = (node as { expression: typeof node }).expression;
  }
  if (node != null && is.MemberExpression(node)) {
    return [generated('('), ...exprPieces, generated(`)?.(${param}); `)];
  }
  return [
    generated(`const _$h: ((event: typeof ${param}) => unknown) | null | undefined = (`),
    ...exprPieces,
    generated(`); if (typeof _$h === "function") { _$h(${param}); } `),
  ];
}

/**
 * Emit replacements for a `bind` attribute when there are NO `@event` attributes
 * on the tag (or when the tag's `@event` attributes are for a different event type).
 *
 * If the tag already carries an authored JSX `onInput`/`onChange`, merges `bind`'s
 * write FIRST into that handler so `bind` always updates before the authored
 * callback runs without duplicating the JSX prop.
 */
export function lowerStandaloneBind(
  plan: BindPlan,
  existingEventHandlers: ReadonlyMap<string, ExistingAttributeInfo>,
): Replacement[] {
  if (plan.attr.incomplete) {
    return [{ start: plan.attr.start, end: plan.attr.end, pieces: plan.readPropPieces }];
  }

  const existingHandler = existingEventHandlers.get(plan.eventPropName);
  if (existingHandler !== undefined) {
    return [
      {
        start: plan.attr.start,
        end: plan.attr.end,
        pieces: plan.readPropPieces,
      },
      {
        start: existingHandler.valueStart,
        end: existingHandler.valueEnd,
        pieces: [
          generated('{(_$b) => { '),
          ...plan.writeStatement('_$b'),
          ...emitOptionalHandlerCall(existingHandler.exprPieces, '_$b'),
          generated('}}'),
        ],
      },
    ];
  }

  return [
    {
      start: plan.attr.start,
      end: plan.attr.end,
      pieces: [
        ...plan.readPropPieces,
        generated(` ${plan.eventPropName}={(_$b) => { `),
        ...plan.writeStatement('_$b'),
        generated('}}'),
      ],
    },
  ];
}
