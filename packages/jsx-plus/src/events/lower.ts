/**
 * `@event` and modifier lowering (`wiki/language/spec/events.md`).
 *
 * Lowering chooses the smallest target that preserves exact left-to-right
 * modifier order, event typing, and lifecycle cleanup:
 *
 * - Pure inline events (`@click={count++}`, `@submit.prevent={save()}`,
 *   `@keydown.enter.shift={run()}`, `@click.if(enabled)={go()}`) lower to
 *   plain JSX `onEvent={...}` with ZERO `@auwla/events` imports.
 * - Events with runtime modifiers (`.debounce`, `.throttle`, `.cooldown`,
 *   `.delay`, `.once`, `.outside`, `.log`, `.emit`, `.flag`, `.sel`,
 *   `.closest`, `.mod`, `.key`, or custom in-scope modifiers), listener options
 *   (`.capture`, `.passive`), or multiple listeners for the same event on one
 *   intrinsic element lower to `@auwla/events`'s `on(...)` eager element ref,
 *   merging cleanly with any authored `ref` attribute.
 * - Component tags (`<Card @select.debounce(200)={pick()} />`) lower to
 *   `onSelect={pipe(...)}` whose `Symbol.for('auwla.eventPipe')` descriptor
 *   is bound by `@auwla/runtime` to the child component instance's lifecycle.
 */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import {
  emitOptionalHandlerCall,
  type BindPlan,
  type ExistingAttributeInfo,
} from '../bind/lower';
import type { Explanation, Repair } from '../diagnostics';
import { childExpression, childStatements, hasError } from '../host';
import { MESSAGES } from '../messages';
import { anchored, assemble, copied, generated, type Piece, type Replacement } from '../source';
import type { ParsedEventAttribute, ParsedEventHandler, ParsedModifier } from './parse';
import type { EventScopeSite } from './scope';

/** Basic inline modifiers that compile directly to JS without importing `@auwla/events`. */
const INLINE_NO_ARG_MODIFIERS = new Set([
  'prevent',
  'stop',
  'stopImmediate',
  'self',
  'ctrl',
  'shift',
  'alt',
  'meta',
  'exact',
  'enter',
  'esc',
  'escape',
  'tab',
  'space',
  'backspace',
  'delete',
  'up',
  'down',
  'left',
  'middle',
  'right',
]);

/** Native `addEventListener` option modifiers. */
const LISTENER_OPTION_MODIFIERS = new Set(['capture', 'passive']);

/** Built-in `@auwla/events` modifiers that require at least one argument. */
const REQUIRED_ARG_MODIFIERS = new Set(['sel', 'closest', 'emit', 'flag', 'key']);

/** Dispatch-time native Event methods that cannot run after an async timing modifier. */
const DISPATCH_MODIFIERS = new Set(['prevent', 'stop', 'stopImmediate']);

/** Timing modifiers that defer execution outside the native event dispatch turn. */
const TIMING_MODIFIERS = new Set(['debounce', 'throttle', 'cooldown', 'delay']);

/** Built-in `@auwla/events` modifiers that are auto-imported unless shadowed in lexical scope. */
export const RUNTIME_EVENT_MODIFIERS = new Set([
  'debounce',
  'throttle',
  'cooldown',
  'delay',
  'once',
  'outside',
  'log',
  'emit',
  'flag',
  'sel',
  'closest',
  'mod',
  'key',
]);

/** Keyboard events where `.left`/`.right` refer to ArrowLeft/ArrowRight instead of mouse buttons. */
const KEYBOARD_EVENTS = new Set(['keydown', 'keyup', 'keypress']);

/** Alias prefix for compiler-generated imports from `@auwla/events`. */
export const EVENT_IMPORT_PREFIX = '_$aw_ev_';

export interface ExistingRefAttribute {
  /** Authored range of the `ref` value (including `{...}` / `(...)` / identifier). */
  readonly valueStart: number;
  readonly valueEnd: number;
  /** Normalized pieces of the inner ref expression (without outer JSX braces). */
  readonly exprPieces: readonly Piece[];
}

export interface LowerTagEventsOptions {
  readonly source: string;
  /** The code is for TypeScript to check, not to run. */
  readonly checking: boolean;
  readonly tagName: string;
  readonly events: readonly ParsedEventAttribute[];
  readonly existingRef: ExistingRefAttribute | null;
  readonly existingEventProps?: ReadonlySet<string>;
  /** Full info for authored JSX `onEvent` handlers so `bind` + `onInput` + `@input` keep `bind`-first order. */
  readonly existingEventHandlers?: ReadonlyMap<string, ExistingAttributeInfo>;
  /** Optional planned `bind` on this tag so `bind` runs before matching `@input`/`@change`. */
  readonly bindPlan?: BindPlan | null;
  readonly shadowedScopes?: ReadonlyMap<number, ReadonlySet<string>>;
  readonly imports: Set<string>;
  readonly usedShadowable: Set<string>;
  readonly scopeSites: EventScopeSite[];
  error(explanation: Explanation, start: number, end?: number, repairs?: readonly Repair[]): never;
}

/** Intrinsic HTML/SVG/custom tags start with a lowercase letter and have no dot. */
function isIntrinsicTag(tagName: string): boolean {
  return /^[a-z]/.test(tagName) && !tagName.includes('.');
}

/** Convert an authored `@event` name into its JSX `onEvent` attribute name. */
export function jsxEventPropName(eventName: string): string {
  const lower = eventName.toLowerCase();
  if (lower === 'doubleclick') return 'onDoubleClick';
  return `on${eventName[0]!.toUpperCase()}${eventName.slice(1)}`;
}

/** Convert an authored `@event` name into its native DOM `addEventListener` type. */
export function domEventType(eventName: string): string {
  const lower = eventName.toLowerCase();
  return lower === 'doubleclick' ? 'dblclick' : lower;
}

type HandlerShape =
  | { readonly kind: 'none' }
  | { readonly kind: 'function'; readonly pieces: readonly Piece[] }
  | { readonly kind: 'identifier'; readonly pieces: readonly Piece[] }
  | { readonly kind: 'member'; readonly pieces: readonly Piece[]; readonly optional: boolean }
  | {
    readonly kind: 'expression';
    readonly pieces: readonly Piece[];
    readonly usesEvent: boolean;
    readonly isAsync: boolean;
    /** `{a = 1; b = 2}` or `{if (ready) save()}`: a function body, with no value of its own. */
    readonly isStatements: boolean;
  };

/** Unwrap parens and TS assertions to classify the handler expression shape. */
function unwrapAst(node: Node): Node {
  let current = node;
  for (;;) {
    if (
      is.ParenthesizedExpression(current)
      || is.TSAsExpression(current)
      || is.TSNonNullExpression(current)
      || is.TSSatisfiesExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

/** Check whether code contains a free reference to `$event` or top-level `await`. */
function inspectCode(code: Node): { usesEvent: boolean; isAsync: boolean } {
  let usesEvent = false;
  let isAsync = false;

  walk(code, {
    enter(node, ctx) {
      if (is.Function(node)) {
        // An `await` inside a nested arrow/function belongs to that nested function.
        // Still check whether nested code references `$event` unless shadowed by a param.
        if (referencesDollarEvent(node)) {
          usesEvent = true;
        }
        ctx.skip();
        return;
      }
      if (is.AwaitExpression(node) || (is.ForOfStatement(node) && node.await)) {
        isAsync = true;
      }
      if (is.Identifier(node) && node.name === '$event') {
        usesEvent = true;
      }
    },
  });

  return { usesEvent, isAsync };
}

function referencesDollarEvent(fn: Node): boolean {
  let found = false;
  walk(fn, {
    enter(node) {
      if (is.Identifier(node) && node.name === '$event') {
        found = true;
      }
    },
  });
  return found;
}

function classifyHandler(handler: ParsedEventHandler | null): HandlerShape {
  if (handler === null) {
    return { kind: 'none' };
  }

  if (handler.kind === 'identifier') {
    return { kind: 'identifier', pieces: handler.pieces };
  }

  const exprText = assemble(handler.pieces).code;
  const parsed = childExpression(exprText);
  if (parsed.expression === undefined || hasError(parsed.diagnostics)) {
    const body = childStatements(exprText);
    if (!hasError(body.diagnostics)) {
      const inspected = body.statements.map(inspectCode);
      return {
        kind: 'expression',
        pieces: handler.pieces,
        usesEvent: inspected.some((statement) => statement.usesEvent),
        isAsync: inspected.some((statement) => statement.isAsync),
        isStatements: true,
      };
    }
  }
  if (parsed.expression === undefined) {
    // Let host/TS validation diagnose malformed expressions while preserving spans.
    return {
      kind: 'expression', pieces: handler.pieces, usesEvent: exprText.includes('$event'), isAsync: false, isStatements: false,
    };
  }

  const unwrapped = unwrapAst(parsed.expression);
  if (is.ArrowFunctionExpression(unwrapped) || is.FunctionExpression(unwrapped)) {
    return { kind: 'function', pieces: handler.pieces };
  }
  if (is.Identifier(unwrapped)) {
    return { kind: 'identifier', pieces: handler.pieces };
  }
  if (is.MemberExpression(unwrapped)) {
    return { kind: 'member', pieces: handler.pieces, optional: false };
  }
  if (is.ChainExpression(unwrapped) && is.MemberExpression(unwrapped.expression)) {
    return { kind: 'member', pieces: handler.pieces, optional: true };
  }

  const { usesEvent, isAsync } = inspectCode(parsed.expression);
  return { kind: 'expression', pieces: handler.pieces, usesEvent, isAsync, isStatements: false };
}

/** Check whether a modifier argument expression is a simple constant literal. */
function isSimpleLiteral(pieces: readonly Piece[]): boolean {
  const code = assemble(pieces).code.trim();
  const parsed = childExpression(code);
  if (parsed.expression === undefined) return false;
  const unwrapped = unwrapAst(parsed.expression);
  if (is.Literal(unwrapped)) {
    return !('regex' in unwrapped);
  }
  if (
    is.UnaryExpression(unwrapped)
    && (unwrapped.operator === '-' || unwrapped.operator === '+')
    && is.Literal(unwrapped.argument)
    && typeof unwrapped.argument.value === 'number'
  ) {
    return true;
  }
  return false;
}

/** Check whether a modifier argument expression is a numeric literal. */
function isNumericLiteral(pieces: readonly Piece[]): boolean {
  const code = assemble(pieces).code.trim();
  const parsed = childExpression(code);
  if (parsed.expression === undefined) return false;
  const unwrapped = unwrapAst(parsed.expression);
  if (is.Literal(unwrapped) && typeof unwrapped.value === 'number') return true;
  if (
    is.UnaryExpression(unwrapped)
    && (unwrapped.operator === '-' || unwrapped.operator === '+')
    && is.Literal(unwrapped.argument)
    && typeof unwrapped.argument.value === 'number'
  ) {
    return true;
  }
  return false;
}

/** Check if an inline `.if(...)` condition references `$event`. */
function conditionUsesEvent(pieces: readonly Piece[]): boolean {
  const code = assemble(pieces).code;
  const parsed = childExpression(code);
  if (parsed.expression === undefined) return code.includes('$event');
  return inspectCode(parsed.expression).usesEvent;
}

/** Check whether a modifier argument waits for a promise, which no modifier does. */
function awaits(pieces: readonly Piece[]): boolean {
  const { code } = assemble(pieces);
  if (!code.includes('await')) return false;
  const parsed = childExpression(code);
  return parsed.expression !== undefined && inspectCode(parsed.expression).isAsync;
}

/** Emit the JS statement(s) for one inline modifier using parameter `param`. */
function emitInlineModifier(
  modifier: ParsedModifier,
  eventType: string,
  param: string,
  exactSystem: {
    readonly ctrl: boolean;
    readonly shift: boolean;
    readonly alt: boolean;
    readonly meta: boolean;
    readonly mod: boolean;
  },
  useImport: (name: string) => string,
): Piece[] {
  const name = modifier.name;
  const isKeyboard = KEYBOARD_EVENTS.has(eventType);

  switch (name) {
    case 'prevent':
      return [generated(`${param}.preventDefault(); `)];
    case 'stop':
      return [generated(`${param}.stopPropagation(); `)];
    case 'stopImmediate':
      return [generated(`${param}.stopImmediatePropagation(); `)];
    case 'self':
      return [generated(`if (${param}.target !== ${param}.currentTarget) return; `)];
    case 'ctrl':
      return [generated(`if (!${param}.ctrlKey) return; `)];
    case 'shift':
      return [generated(`if (!${param}.shiftKey) return; `)];
    case 'alt':
      return [generated(`if (!${param}.altKey) return; `)];
    case 'meta':
      return [generated(`if (!${param}.metaKey) return; `)];
    case 'exact': {
      const checks: string[] = [];
      if (!exactSystem.shift) checks.push(`${param}.shiftKey`);
      if (!exactSystem.alt) checks.push(`${param}.altKey`);
      if (exactSystem.mod) {
        const isMac = useImport('isMac');
        if (!exactSystem.ctrl && !exactSystem.meta) {
          checks.push(`(${isMac}() ? ${param}.ctrlKey : ${param}.metaKey)`);
        } else if (!exactSystem.ctrl) {
          checks.push(`(${isMac}() && ${param}.ctrlKey)`);
        } else if (!exactSystem.meta) {
          checks.push(`(!${isMac}() && ${param}.metaKey)`);
        }
      } else {
        if (!exactSystem.ctrl) checks.push(`${param}.ctrlKey`);
        if (!exactSystem.meta) checks.push(`${param}.metaKey`);
      }
      if (checks.length === 0) return [];
      return [generated(`if (${checks.join(' || ')}) return; `)];
    }
    case 'enter':
      return [generated(`if (${param}.key !== 'Enter') return; `)];
    case 'esc':
    case 'escape':
      return [generated(`if (${param}.key !== 'Escape') return; `)];
    case 'tab':
      return [generated(`if (${param}.key !== 'Tab') return; `)];
    case 'space':
      return [generated(`if (${param}.key !== ' ' && ${param}.key !== 'Spacebar') return; `)];
    case 'backspace':
      return [generated(`if (${param}.key !== 'Backspace') return; `)];
    case 'delete':
      return [generated(`if (${param}.key !== 'Delete') return; `)];
    case 'up':
      return [generated(`if (${param}.key !== 'ArrowUp') return; `)];
    case 'down':
      return [generated(`if (${param}.key !== 'ArrowDown') return; `)];
    case 'left':
      return isKeyboard
        ? [generated(`if (${param}.key !== 'ArrowLeft') return; `)]
        : [generated(`if (${param}.button !== 0) return; `)];
    case 'middle':
      return [generated(`if (${param}.button !== 1) return; `)];
    case 'right':
      return isKeyboard
        ? [generated(`if (${param}.key !== 'ArrowRight') return; `)]
        : [generated(`if (${param}.button !== 2) return; `)];
    case 'if': {
      const cond = modifier.args![0]!;
      return [generated('if (!('), ...cond.pieces, generated(')) return; ')];
    }
    default:
      return [];
  }
}

interface AnalyzedEvent {
  readonly checking: boolean;
  readonly attr: ParsedEventAttribute;
  readonly eventType: string;
  readonly handler: HandlerShape;
  readonly capture: boolean;
  readonly passive: boolean;
  readonly outside: boolean;
  readonly needsRuntimePipeline: boolean;
  readonly exactSystem: {
    readonly ctrl: boolean;
    readonly shift: boolean;
    readonly alt: boolean;
    readonly meta: boolean;
    readonly mod: boolean;
  };
  readonly steps: readonly (
    | { readonly kind: 'inline'; readonly modifier: ParsedModifier }
    | { readonly kind: 'builtin'; readonly modifier: ParsedModifier }
    | { readonly kind: 'custom'; readonly modifier: ParsedModifier }
    | { readonly kind: 'incomplete'; readonly modifier: ParsedModifier }
  )[];
}

function analyzeEvent(
  attr: ParsedEventAttribute,
  intrinsic: boolean,
  options: LowerTagEventsOptions,
): AnalyzedEvent {
  const shadowed = options.shadowedScopes?.get(attr.start);
  const shadowableOnAttr: string[] = [];

  let capture = false;
  let passive = false;
  let outside = false;
  let hasPrevent = false;
  let preventModifier: ParsedModifier | null = null;
  let passiveModifier: ParsedModifier | null = null;
  let firstTimingModifier: ParsedModifier | null = null;
  let needsRuntimePipeline = false;

  const exactSystem = {
    ctrl: false,
    shift: false,
    alt: false,
    meta: false,
    mod: false,
  };

  const steps: AnalyzedEvent['steps'][number][] = [];

  for (const mod of attr.modifiers) {
    const { name } = mod;

    // 0. Checking-only incomplete trailing dot (`@click.|`): emit an anchored
    // slot inside the modifier array so TS 7.1 suggests in-scope modifiers.
    if (mod.incomplete === true) {
      needsRuntimePipeline = true;
      steps.push({ kind: 'incomplete', modifier: mod });
      continue;
    }

    const awaited = mod.args?.find((arg) => awaits(arg.pieces));
    if (awaited !== undefined) {
      options.error(MESSAGES.modifierAwait(name), awaited.start, awaited.end);
    }

    // 1. Native listener options (`.capture`, `.passive`).
    if (LISTENER_OPTION_MODIFIERS.has(name)) {
      if (mod.args !== null) {
        options.error(MESSAGES.modifierUnexpectedArgs(name), mod.argsOpen!, mod.end);
      }
      if (!intrinsic) {
        options.error(MESSAGES.domModifierOnComponent(name, options.tagName), mod.dotOffset, mod.end);
      }
      if (name === 'capture') capture = true;
      if (name === 'passive') {
        passive = true;
        passiveModifier = mod;
      }
      needsRuntimePipeline = true;
      continue;
    }

    // 2. `.if(condition)` inline conditional guard.
    if (name === 'if') {
      if (mod.args === null || mod.args.length !== 1) {
        options.error(MESSAGES.ifModifierNeedsCondition(), mod.dotOffset, mod.end);
      }
      steps.push({ kind: 'inline', modifier: mod });
      continue;
    }

    // 3. Basic inline modifiers (`.prevent`, `.stop`, `.self`, keys, system keys).
    if (INLINE_NO_ARG_MODIFIERS.has(name)) {
      if (mod.args !== null) {
        options.error(MESSAGES.modifierUnexpectedArgs(name), mod.argsOpen!, mod.end);
      }
      if (name === 'prevent') {
        hasPrevent = true;
        preventModifier = mod;
      }
      if (name === 'ctrl') exactSystem.ctrl = true;
      if (name === 'shift') exactSystem.shift = true;
      if (name === 'alt') exactSystem.alt = true;
      if (name === 'meta') exactSystem.meta = true;

      if (DISPATCH_MODIFIERS.has(name) && firstTimingModifier !== null) {
        options.error(
          MESSAGES.dispatchAfterTiming(name, firstTimingModifier.name),
          mod.dotOffset,
          mod.end,
        );
      }

      steps.push({ kind: 'inline', modifier: mod });
      continue;
    }

    // 4. Built-in `@auwla/events` modifiers (shadowed when a binding of that name is in scope).
    if (RUNTIME_EVENT_MODIFIERS.has(name)) {
      shadowableOnAttr.push(name);
      options.usedShadowable.add(name);

      if (shadowed?.has(name)) {
        needsRuntimePipeline = true;
        steps.push({ kind: 'custom', modifier: mod });
        continue;
      }

      if (name === 'outside') {
        if (mod.args !== null) {
          options.error(MESSAGES.modifierUnexpectedArgs('outside'), mod.argsOpen!, mod.end);
        }
        if (!intrinsic) {
          options.error(MESSAGES.domModifierOnComponent('outside', options.tagName), mod.dotOffset, mod.end);
        }
        outside = true;
        needsRuntimePipeline = true;
        continue;
      }

      if (name === 'once' || name === 'mod') {
        if (mod.args !== null) {
          options.error(MESSAGES.modifierUnexpectedArgs(name), mod.argsOpen!, mod.end);
        }
        if (name === 'mod') {
          exactSystem.mod = true;
        }
      }

      if (REQUIRED_ARG_MODIFIERS.has(name) && (mod.args === null || mod.args.length === 0)) {
        options.error(MESSAGES.modifierMissingArgs(name), mod.dotOffset, mod.end);
      }

      if (TIMING_MODIFIERS.has(name) && firstTimingModifier === null) {
        firstTimingModifier = mod;
      }

      needsRuntimePipeline = true;
      steps.push({ kind: 'builtin', modifier: mod });
      continue;
    }

    // 5. Custom modifier resolved from lexical scope.
    needsRuntimePipeline = true;
    steps.push({ kind: 'custom', modifier: mod });
  }

  if (passive && hasPrevent) {
    const target = passiveModifier!.dotOffset > preventModifier!.dotOffset ? passiveModifier! : preventModifier!;
    options.error(MESSAGES.passiveWithPrevent(), target.dotOffset, target.end);
  }

  if (shadowableOnAttr.length > 0) {
    options.scopeSites.push({ at: attr.start, candidates: shadowableOnAttr });
  }

  return {
    checking: options.checking,
    attr,
    eventType: domEventType(attr.eventName),
    handler: classifyHandler(attr.handler),
    capture,
    passive,
    outside,
    needsRuntimePipeline,
    exactSystem,
    steps,
  };
}

/**
 * Call an authored handler, a name or `object.method`, with the event.
 *
 * A handler that takes no arguments suits every event, and `onClick={add}` accepts it. TypeScript
 * doesn't accept the call `add(event)` though, so for checking the handler is passed on as an event
 * handler instead. A handler for something else is then reported at its own place in the source.
 */
function emitHandlerCall(
  handler: { readonly pieces: readonly Piece[]; readonly optional?: boolean },
  param: string,
  checking: boolean,
): Piece[] {
  const call = handler.optional ? `?.(${param})` : `(${param})`;
  if (!checking) {
    return [...handler.pieces, generated(call)];
  }
  const missing = handler.optional ? ' | null | undefined' : '';
  return [
    generated(`(<_$R,>(_$h: ((event: typeof ${param}) => _$R)${missing}) => _$h${call})(`),
    ...handler.pieces,
    generated(')'),
  ];
}

/** Emit a plain JSX `onEvent={...}` attribute when no runtime pipeline is required. */
function emitPureInlineAttribute(
  analyzed: AnalyzedEvent,
  useImport: (name: string) => string,
  prependWrite?: (param: string) => Piece[],
): Piece[] {
  const propName = jsxEventPropName(analyzed.attr.eventName);
  const { handler, steps, eventType, exactSystem } = analyzed;

  // Fast path: no modifiers and no prepended `bind` assignment.
  if (steps.length === 0 && prependWrite === undefined) {
    if (handler.kind === 'identifier' || handler.kind === 'function') {
      return [generated(`${propName}={`), ...handler.pieces, generated('}')];
    }
    if (handler.kind === 'member') {
      return [generated(`${propName}={(_$e) => `), ...emitHandlerCall(handler, '_$e', analyzed.checking), generated('}')];
    }
    if (handler.kind === 'expression') {
      const prefix = handler.isAsync ? 'async ' : '';
      const param = handler.usesEvent ? '$event' : '';
      return [generated(`${propName}={${prefix}(${param}) => { `), ...handler.pieces, generated('; }}')];
    }
    return [generated(`${propName}={() => {}}`)];
  }

  // Inline modifiers or prepended `bind` write: run `bind` first, then modifiers left-to-right, then handler.
  const anyIfUsesEvent = steps.some((step) => step.kind === 'inline'
    && step.modifier.name === 'if'
    && conditionUsesEvent(step.modifier.args![0]!.pieces));
  const param = (handler.kind === 'expression' && handler.usesEvent) || anyIfUsesEvent ? '$event' : '_$e';
  const isAsync = handler.kind === 'expression' && handler.isAsync;
  const prefix = isAsync ? 'async ' : '';

  const pieces: Piece[] = [generated(`${propName}={${prefix}(${param}) => { `)];
  if (prependWrite !== undefined) {
    pieces.push(...prependWrite(param));
  }
  for (const step of steps) {
    if (step.kind === 'inline') {
      pieces.push(...emitInlineModifier(step.modifier, eventType, param, exactSystem, useImport));
    }
  }

  if (handler.kind === 'identifier' || handler.kind === 'member') {
    pieces.push(generated('return '), ...emitHandlerCall(handler, param, analyzed.checking), generated('; }}'));
  } else if (handler.kind === 'function') {
    // Bind through a typed local so TypeScript contextually types the authored
    // function's parameters from `onEvent` without TS7006 implicit-any errors.
    pieces.push(
      generated(`const _$h: (event: typeof ${param}) => unknown = `),
      ...handler.pieces,
      generated(`; return _$h(${param}); }` + '}'),
    );
  } else if (handler.kind === 'expression') {
    pieces.push(...handler.pieces, generated('; }}'));
  } else {
    pieces.push(generated('}}'));
  }

  return pieces;
}

/** Emit the handler argument for `on(...)` or `pipe(...)`. */
function emitPipelineHandler({ handler, checking }: AnalyzedEvent): Piece[] {
  if (handler.kind === 'none') {
    return [generated('void 0')];
  }
  if (handler.kind === 'identifier' || handler.kind === 'function') {
    return [...handler.pieces];
  }
  if (handler.kind === 'member') {
    return [generated('(_$e) => '), ...emitHandlerCall(handler, '_$e', checking)];
  }
  const prefix = handler.isAsync ? 'async ' : '';
  const param = handler.usesEvent ? '$event' : '';
  if (handler.isStatements) {
    return [generated(`${prefix}(${param}) => { `), ...handler.pieces, generated('; }')];
  }
  // Return the expression's value so modifiers such as `.flag("saving")` can
  // observe a returned Promise from `@click.flag("saving")={save()}`.
  return [generated(`${prefix}(${param}) => (`), ...handler.pieces, generated(')')];
}

/** Emit one built-in `@auwla/events` modifier step. */
function emitBuiltinModifier(
  modifier: ParsedModifier,
  useImport: (name: string) => string,
): Piece[] {
  const { name, args } = modifier;

  // Timing modifiers: wrap non-literal first argument (wait ms) in a getter
  // so reactive durations stay fresh without resetting pending timers.
  if (TIMING_MODIFIERS.has(name)) {
    const fn = useImport(name);
    if (args === null || args.length === 0) {
      return [generated(`${fn}()`)];
    }
    const pieces: Piece[] = [generated(`${fn}(`)];
    const first = args[0]!;
    if (isNumericLiteral(first.pieces)) {
      pieces.push(...first.pieces);
    } else {
      pieces.push(generated('() => ('), ...first.pieces, generated(')'));
    }
    for (let index = 1; index < args.length; index++) {
      pieces.push(generated(', '), ...args[index]!.pieces);
    }
    pieces.push(generated(')'));
    return pieces;
  }

  // Zero-argument built-ins (`once`, `mod`).
  if (name === 'once' || name === 'mod') {
    return [generated(`${useImport(name)}()`)];
  }

  // Event-time argument modifiers (`log`, `emit`, `flag`, `sel`, `closest`, `key`).
  if (args === null || args.length === 0) {
    return [generated(`${useImport(name)}()`)];
  }

  const allStatic = args.every((arg) => isSimpleLiteral(arg.pieces));
  if (allStatic) {
    const pieces: Piece[] = [generated(`${useImport(name)}(`)];
    args.forEach((arg, index) => {
      if (index > 0) pieces.push(generated(', '));
      pieces.push(...arg.pieces);
    });
    pieces.push(generated(')'));
    return pieces;
  }

  // Dynamic or `$event`-reading args use the `*Lazy` helper so values evaluate
  // freshly on each accepted event.
  const lazyFn = useImport(`${name}Lazy`);
  if (name === 'sel' || name === 'closest') {
    return [generated(`${lazyFn}(($event) => (`), ...args[0]!.pieces, generated('))')];
  }
  const pieces: Piece[] = [generated(`${lazyFn}(($event) => [`)];
  args.forEach((arg, index) => {
    if (index > 0) pieces.push(generated(', '));
    pieces.push(...arg.pieces);
  });
  pieces.push(generated('])'));
  return pieces;
}

/** Emit the ordered modifier array for `on(...)` or `pipe(...)`. */
function emitModifierList(
  analyzed: AnalyzedEvent,
  source: string,
  useImport: (name: string) => string,
): Piece[] {
  const { steps, eventType, exactSystem } = analyzed;
  if (steps.length === 0) {
    return [];
  }

  const entries: Piece[][] = [];
  let pendingInline: ParsedModifier[] = [];

  const flushInline = (): void => {
    if (pendingInline.length === 0) return;
    const stage: Piece[] = [generated('(_$n) => (_$e) => { ')];
    for (const mod of pendingInline) {
      stage.push(...emitInlineModifier(mod, eventType, '_$e', exactSystem, useImport));
    }
    stage.push(generated('return _$n(_$e); }'));
    entries.push(stage);
    pendingInline = [];
  };

  for (const step of steps) {
    if (step.kind === 'inline' && step.modifier.name !== 'if') {
      pendingInline.push(step.modifier);
      continue;
    }
    flushInline();
    if (step.kind === 'inline') {
      // The condition may read a list row's item. `when(...)` takes a newer row's condition while
      // the chain stays mounted; an inline stage would keep reading the first row's.
      const condition = step.modifier.args![0]!.pieces;
      const param = conditionUsesEvent(condition) ? '$event' : '';
      entries.push([generated(`${useImport('when')}((${param}) => (`), ...condition, generated('))')]);
    } else if (step.kind === 'builtin') {
      entries.push(emitBuiltinModifier(step.modifier, useImport));
    } else if (step.kind === 'incomplete') {
      entries.push([anchored(step.modifier.nameStart)]);
    } else {
      const mod = step.modifier;
      const ident = copied(source, mod.nameStart, mod.nameEnd);
      if (mod.args === null) {
        entries.push([ident]);
      } else {
        // `made(confirm, "Delete " + name)` calls `confirm(...)` and remembers the arguments, so a
        // list row's next render can tell whether they changed. TypeScript checks the plain call.
        const call: Piece[] = analyzed.checking
          ? [ident, generated('(')]
          : [generated(`${useImport('made')}(`), ident];
        mod.args.forEach((arg, index) => {
          if (index > 0 || !analyzed.checking) call.push(generated(', '));
          call.push(...arg.pieces);
        });
        call.push(generated(')'));
        entries.push(call);
      }
    }
  }
  flushInline();

  const pieces: Piece[] = [generated('[')];
  entries.forEach((entry, index) => {
    if (index > 0) pieces.push(generated(', '));
    pieces.push(...entry);
  });
  pieces.push(generated(']'));
  return pieces;
}

/** Emit an `@auwla/events` `on(...)` ref expression for one intrinsic element event. */
function emitOnCall(
  analyzed: AnalyzedEvent,
  tagName: string,
  source: string,
  useImport: (name: string) => string,
): Piece[] {
  const onFn = useImport('on');
  const handlerPieces = emitPipelineHandler(analyzed);
  const modifierPieces = emitModifierList(analyzed, source, useImport);

  const optionParts: string[] = [];
  if (analyzed.capture) optionParts.push('capture: true');
  if (analyzed.passive) optionParts.push('passive: true');
  if (analyzed.outside) optionParts.push('outside: true');

  const eventLiteral = JSON.stringify(analyzed.eventType);
  const tagLiteral = JSON.stringify(tagName);
  const pieces: Piece[] = [
    generated(`${onFn}<${eventLiteral}, ${tagLiteral}>(${eventLiteral}, `),
    ...handlerPieces,
  ];

  if (modifierPieces.length > 0 || optionParts.length > 0) {
    pieces.push(generated(', '));
    if (modifierPieces.length > 0) {
      pieces.push(...modifierPieces);
    } else {
      pieces.push(generated('void 0'));
    }
  }

  if (optionParts.length > 0) {
    pieces.push(generated(`, { ${optionParts.join(', ')} }`));
  }

  pieces.push(generated(')'));
  return pieces;
}

/** Emit an `@auwla/events` `pipe(...)` prop for one component event with runtime modifiers. */
function emitPipeAttribute(
  analyzed: AnalyzedEvent,
  source: string,
  useImport: (name: string) => string,
): Piece[] {
  const propName = jsxEventPropName(analyzed.attr.eventName);
  const pipeFn = useImport('pipe');
  const handlerPieces = emitPipelineHandler(analyzed);
  const modifierPieces = emitModifierList(analyzed, source, useImport);

  return [
    generated(`${propName}={${pipeFn}(${JSON.stringify(analyzed.eventType)}, `),
    ...handlerPieces,
    generated(', '),
    ...(modifierPieces.length > 0 ? modifierPieces : [generated('void 0')]),
    generated(')}'),
  ];
}

/**
 * Lower every `@event` attribute on one opening tag into non-overlapping
 * `Replacement` entries. Merges runtime DOM event refs with any existing `ref`.
 */
export function lowerTagEvents(options: LowerTagEventsOptions): {
  readonly replacements: Replacement[];
  readonly bindHandled: boolean;
  readonly absorbedEventProp: ExistingAttributeInfo | null;
  /** Whether a replacement stands for the value of the authored `ref`, which is written as it was otherwise. */
  readonly refMerged: boolean;
} {
  const { source, tagName, events, existingRef, existingEventProps, existingEventHandlers, bindPlan, imports } = options;
  const intrinsic = isIntrinsicTag(tagName);

  const useImport = (name: string): string => {
    imports.add(name);
    return `${EVENT_IMPORT_PREFIX}${name}`;
  };

  const analyzedList = events.map((attr) => analyzeEvent(attr, intrinsic, options));

  // If the same intrinsic DOM event appears multiple times on one tag
  // (e.g. `@click.shift={a()} @click.ctrl={b()}` or `onClick={a} @click={b}`),
  // attach `@event` listeners via `on(...)` so every listener runs without
  // overwriting or duplicating `onClick`.
  const eventCounts = new Map<string, number>();
  for (const item of analyzedList) {
    eventCounts.set(item.eventType, (eventCounts.get(item.eventType) ?? 0) + 1);
  }

  // Coordinate with `bind` on this tag so `bind` always updates its target
  // BEFORE any matching `@input` / `@change` or `onInput` / `onChange` handler runs (dx.md §6.3).
  const activeBind = bindPlan != null && !bindPlan.attr.incomplete ? bindPlan : null;
  const bindMatchingCount = activeBind !== null ? (eventCounts.get(activeBind.eventType) ?? 0) : 0;
  let bindHandled = false;
  let absorbedEventProp: ExistingAttributeInfo | null = null;

  const replacements: Replacement[] = [];
  const runtimeRefs: { readonly attr: ParsedEventAttribute | null; readonly pieces: Piece[] }[] = [];
  const seenComponentProps = new Set<string>(existingEventProps);

  if (activeBind !== null && bindMatchingCount > 0) {
    const existingHandler = existingEventHandlers?.get(activeBind.eventPropName);
    const existingBindProp = existingEventProps?.has(activeBind.eventPropName) ?? false;
    const singleMatching = bindMatchingCount === 1
      ? analyzedList.find((item) => item.eventType === activeBind.eventType)
      : undefined;
    const inlineMerge = singleMatching !== undefined && !singleMatching.needsRuntimePipeline && !existingBindProp;
    if (!inlineMerge) {
      // Prepend `bind` as the VERY FIRST runtime listener in `ref={[on(bind), ...]}` so it
      // registers and fires before authored `onInput`/`onChange` and `@input`/`@change`
      // modifiers regardless of attribute order.
      const onFn = useImport('on');
      const eventLiteral = JSON.stringify(activeBind.eventType);
      const tagLiteral = JSON.stringify(tagName);
      runtimeRefs.push({
        attr: null,
        pieces: [
          generated(`${onFn}<${eventLiteral}, ${tagLiteral}>(${eventLiteral}, (_$b) => { `),
          ...activeBind.writeStatement('_$b'),
          generated('})'),
        ],
      });
      // When the tag combines ALL THREE (`bind`, `onInput`, and `@input`), lift the authored
      // JSX `onInput`/`onChange` into `ref` right after `bind` so `onInput` cannot fire before `bind`.
      if (existingHandler !== undefined) {
        absorbedEventProp = existingHandler;
        runtimeRefs.push({
          attr: null,
          pieces: [
            generated(`${onFn}<${eventLiteral}, ${tagLiteral}>(${eventLiteral}, (_$b) => { `),
            ...emitOptionalHandlerCall(existingHandler.exprPieces, '_$b'),
            generated('})'),
          ],
        });
        replacements.push({
          start: existingHandler.attrStart,
          end: existingHandler.attrEnd,
          pieces: [],
        });
      }
      replacements.push({
        start: activeBind.attr.start,
        end: activeBind.attr.end,
        pieces: activeBind.readPropPieces,
      });
      bindHandled = true;
    }
  }

  for (const item of analyzedList) {
    const propName = jsxEventPropName(item.attr.eventName);
    const duplicateIntrinsic = intrinsic
      && ((eventCounts.get(item.eventType) ?? 0) > 1 || (existingEventProps?.has(propName) ?? false));

    if (!intrinsic) {
      if (seenComponentProps.has(propName)) {
        options.error(
          MESSAGES.duplicateComponentEvent(item.attr.eventName, propName, tagName),
          item.attr.start,
          item.attr.end,
        );
      }
      seenComponentProps.add(propName);
    }

    if (intrinsic && (item.needsRuntimePipeline || duplicateIntrinsic)) {
      runtimeRefs.push({
        attr: item.attr,
        pieces: emitOnCall(item, tagName, source, useImport),
      });
    } else if (!intrinsic && item.needsRuntimePipeline) {
      replacements.push({
        start: item.attr.start,
        end: item.attr.end,
        pieces: emitPipeAttribute(item, source, useImport),
      });
    } else {
      const prependBind = activeBind !== null && !bindHandled && item.eventType === activeBind.eventType
        ? activeBind.writeStatement
        : undefined;
      if (prependBind !== undefined) {
        replacements.push({
          start: activeBind!.attr.start,
          end: activeBind!.attr.end,
          pieces: activeBind!.readPropPieces,
        });
        bindHandled = true;
      }
      replacements.push({
        start: item.attr.start,
        end: item.attr.end,
        pieces: emitPureInlineAttribute(item, useImport, prependBind),
      });
    }
  }

  if (runtimeRefs.length > 0) {
    if (existingRef !== null) {
      // Merge into the tag's existing `ref` attribute as an array `[existing, on(...), ...]`.
      const merged: Piece[] = [generated('{['), ...existingRef.exprPieces];
      for (const entry of runtimeRefs) {
        merged.push(generated(', '), ...entry.pieces);
      }
      merged.push(generated(']}'));
      replacements.push({
        start: existingRef.valueStart,
        end: existingRef.valueEnd,
        pieces: merged,
      });
      for (const entry of runtimeRefs) {
        if (entry.attr !== null) {
          replacements.push({
            start: entry.attr.start,
            end: entry.attr.end,
            pieces: [],
          });
        }
      }
    } else {
      // Emit `ref={...}` at the first runtime `@event` position, dropping the rest.
      const hostEntry = runtimeRefs.find((entry) => entry.attr !== null)!;
      const refPieces: Piece[] = runtimeRefs.length === 1
        ? [generated('ref={'), ...runtimeRefs[0]!.pieces, generated('}')]
        : [
          generated('ref={['),
          ...runtimeRefs.flatMap((entry, index) => (index > 0 ? [generated(', '), ...entry.pieces] : entry.pieces)),
          generated(']}'),
        ];
      replacements.push({
        start: hostEntry.attr!.start,
        end: hostEntry.attr!.end,
        pieces: refPieces,
      });
      for (const entry of runtimeRefs) {
        if (entry.attr !== null && entry !== hostEntry) {
          replacements.push({
            start: entry.attr.start,
            end: entry.attr.end,
            pieces: [],
          });
        }
      }
    }
  }

  return { replacements, bindHandled, absorbedEventProp, refMerged: runtimeRefs.length > 0 && existingRef !== null };
}

/** Build the single appended ESM import statement for auto-imported `@auwla/events` helpers. */
export function buildEventImportStatement(imports: ReadonlySet<string>): string {
  const names = [...imports].sort();
  if (names.length === 0) return '';
  const specifiers = names.map((name) => `${name} as ${EVENT_IMPORT_PREFIX}${name}`).join(', ');
  return `\nimport { ${specifiers} } from '@auwla/events';\n`;
}
