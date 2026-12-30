/**
 * Shared editor completions and hover documentation for `@event` attributes
 * and modifiers (DX-36, DX-53).
 *
 * Independent of any editor SDK: VS Code and other editors consume these pure
 * offset-based helpers directly. Built-in modifier completions complement
 * TypeScript 7.1's native completions for in-scope custom modifiers (`requireAuth`,
 * `confirmAction`, local `log`).
 */
import { parseModule } from '../host';
import { RUNTIME_EVENT_MODIFIERS } from '../events/lower';
import { findShadowedModifiers } from '../events/scope';
import { normalizeForChecking } from '../normalize';
import { readStyleBlocks } from '../styles/blocks';

export interface EventCompletionItem {
  readonly label: string;
  readonly kind: 'event' | 'modifier';
  readonly detail: string;
  readonly documentation: string;
  /** Snippet text (with `${1:...}` placeholders) when `snippet` is true, else plain text. */
  readonly insertText: string;
  readonly snippet: boolean;
  /** Authored UTF-16 `[start, end)` range replaced by inserting this item. */
  readonly replaceRange: readonly [number, number];
  readonly sortText: string;
}

export interface EventCompletionResult {
  readonly kind: 'event' | 'modifier' | 'attribute';
  readonly items: readonly EventCompletionItem[];
}

export interface EventHoverResult {
  readonly range: readonly [number, number];
  readonly markdown: string;
}

interface EventSpec {
  readonly name: string;
  readonly eventType: string;
  readonly docs: string;
}

interface ModifierSpec {
  readonly name: string;
  readonly group: 'inline' | 'runtime' | 'option';
  readonly detail: string;
  readonly docs: string;
  readonly snippet?: string;
  readonly repeatable?: boolean;
  readonly keyboardOnly?: boolean;
  readonly mouseOnly?: boolean;
  readonly domOnly?: boolean;
  readonly dispatch?: boolean;
  readonly timing?: boolean;
}

const COMMON_EVENTS: readonly EventSpec[] = [
  { name: 'click', eventType: 'MouseEvent', docs: 'Fires when the element is clicked.' },
  { name: 'dblclick', eventType: 'MouseEvent', docs: 'Fires when the element is double-clicked.' },
  { name: 'input', eventType: 'Event', docs: 'Fires synchronously as the value of an `<input>`, `<select>`, or `<textarea>` changes.' },
  { name: 'change', eventType: 'Event', docs: 'Fires when an element value is committed.' },
  { name: 'submit', eventType: 'SubmitEvent', docs: 'Fires when a `<form>` is submitted.' },
  { name: 'reset', eventType: 'Event', docs: 'Fires when a `<form>` is reset.' },
  { name: 'keydown', eventType: 'KeyboardEvent', docs: 'Fires when a key is pressed down.' },
  { name: 'keyup', eventType: 'KeyboardEvent', docs: 'Fires when a key is released.' },
  { name: 'focus', eventType: 'FocusEvent', docs: 'Fires when the element receives focus.' },
  { name: 'blur', eventType: 'FocusEvent', docs: 'Fires when the element loses focus.' },
  { name: 'focusin', eventType: 'FocusEvent', docs: 'Fires when the element or a descendant receives focus (bubbles).' },
  { name: 'focusout', eventType: 'FocusEvent', docs: 'Fires when the element or a descendant loses focus (bubbles).' },
  { name: 'pointerdown', eventType: 'PointerEvent', docs: 'Fires when a pointer becomes active.' },
  { name: 'pointerup', eventType: 'PointerEvent', docs: 'Fires when a pointer is no longer active.' },
  { name: 'pointermove', eventType: 'PointerEvent', docs: 'Fires when a pointer changes coordinates.' },
  { name: 'pointerenter', eventType: 'PointerEvent', docs: 'Fires when a pointer enters the element.' },
  { name: 'pointerleave', eventType: 'PointerEvent', docs: 'Fires when a pointer leaves the element.' },
  { name: 'mousedown', eventType: 'MouseEvent', docs: 'Fires when a pointing device button is pressed.' },
  { name: 'mouseup', eventType: 'MouseEvent', docs: 'Fires when a pointing device button is released.' },
  { name: 'mouseenter', eventType: 'MouseEvent', docs: 'Fires when a pointing device enters the element.' },
  { name: 'mouseleave', eventType: 'MouseEvent', docs: 'Fires when a pointing device leaves the element.' },
  { name: 'mousemove', eventType: 'MouseEvent', docs: 'Fires when a pointing device moves over the element.' },
  { name: 'contextmenu', eventType: 'MouseEvent', docs: 'Fires before the context menu opens (right-click).' },
  { name: 'wheel', eventType: 'WheelEvent', docs: 'Fires when a wheel button is rotated.' },
  { name: 'scroll', eventType: 'Event', docs: 'Fires when the document view or an element has been scrolled.' },
  { name: 'touchstart', eventType: 'TouchEvent', docs: 'Fires when one or more touch points are placed on the touch surface.' },
  { name: 'touchmove', eventType: 'TouchEvent', docs: 'Fires when one or more touch points move along the touch surface.' },
  { name: 'touchend', eventType: 'TouchEvent', docs: 'Fires when one or more touch points are removed.' },
  { name: 'dragstart', eventType: 'DragEvent', docs: 'Fires when the user starts dragging an element.' },
  { name: 'dragover', eventType: 'DragEvent', docs: 'Fires when a dragged element is over a valid drop target.' },
  { name: 'drop', eventType: 'DragEvent', docs: 'Fires when a dragged element is dropped on a valid drop target.' },
  { name: 'copy', eventType: 'ClipboardEvent', docs: 'Fires when the user initiates a copy action.' },
  { name: 'paste', eventType: 'ClipboardEvent', docs: 'Fires when the user initiates a paste action.' },
  { name: 'load', eventType: 'Event', docs: 'Fires when a resource has finished loading.' },
  { name: 'error', eventType: 'Event', docs: 'Fires when a resource failed to load.' },
  { name: 'animationend', eventType: 'AnimationEvent', docs: 'Fires when a CSS animation completes.' },
  { name: 'transitionend', eventType: 'TransitionEvent', docs: 'Fires when a CSS transition completes.' },
  { name: 'toggle', eventType: 'Event', docs: 'Fires when a `<details>` or popover element toggles.' },
];

const BUILTIN_MODIFIERS: readonly ModifierSpec[] = [
  // Dispatch-time inline modifiers
  { name: 'prevent', group: 'inline', dispatch: true, detail: 'inline · event.preventDefault()', docs: 'Calls `event.preventDefault()` at this position in the chain.' },
  { name: 'stop', group: 'inline', dispatch: true, detail: 'inline · event.stopPropagation()', docs: 'Calls `event.stopPropagation()` at this position in the chain.' },
  { name: 'stopImmediate', group: 'inline', dispatch: true, detail: 'inline · event.stopImmediatePropagation()', docs: 'Calls `event.stopImmediatePropagation()` at this position in the chain.' },
  { name: 'self', group: 'inline', detail: 'inline · target === currentTarget', docs: 'Runs only when the event originated on this element itself, not a descendant.' },
  { name: 'if', group: 'inline', repeatable: true, detail: 'inline · .if(condition)', snippet: 'if(${1:condition})', docs: 'Evaluates `condition` at event time (may read reactive state and `$event`); stops the chain if falsy.' },

  // System keys (inline)
  { name: 'ctrl', group: 'inline', detail: 'inline · event.ctrlKey', docs: 'Requires the `Ctrl` key to be pressed.' },
  { name: 'shift', group: 'inline', detail: 'inline · event.shiftKey', docs: 'Requires the `Shift` key to be pressed.' },
  { name: 'alt', group: 'inline', detail: 'inline · event.altKey', docs: 'Requires the `Alt` key to be pressed.' },
  { name: 'meta', group: 'inline', detail: 'inline · event.metaKey', docs: 'Requires the `Meta` (`Cmd` / `Win`) key to be pressed.' },
  { name: 'mod', group: 'runtime', detail: '@auwla/events · Cmd (macOS) / Ctrl', docs: 'Requires `metaKey` on macOS/iOS and `ctrlKey` elsewhere (SSR-safe).' },
  { name: 'exact', group: 'inline', detail: 'inline · exact system modifiers', docs: 'Rejects the event if any unlisted system modifier key (`ctrl`, `shift`, `alt`, `meta`) is pressed.' },

  // Keyboard keys (inline)
  { name: 'enter', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Enter'", docs: "Passes only when `event.key === 'Enter'`." },
  { name: 'esc', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Escape'", docs: "Passes only when `event.key === 'Escape'`." },
  { name: 'escape', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Escape'", docs: "Alias for `.esc`. Passes only when `event.key === 'Escape'`." },
  { name: 'tab', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Tab'", docs: "Passes only when `event.key === 'Tab'`." },
  { name: 'space', group: 'inline', keyboardOnly: true, detail: "inline · event.key === ' '", docs: "Passes only when `event.key === ' '` (or `'Spacebar'`)." },
  { name: 'backspace', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Backspace'", docs: "Passes only when `event.key === 'Backspace'`." },
  { name: 'delete', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'Delete'", docs: "Passes only when `event.key === 'Delete'`." },
  { name: 'up', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'ArrowUp'", docs: "Passes only when `event.key === 'ArrowUp'`." },
  { name: 'down', group: 'inline', keyboardOnly: true, detail: "inline · event.key === 'ArrowDown'", docs: "Passes only when `event.key === 'ArrowDown'`." },
  { name: 'left', group: 'inline', detail: 'inline · ArrowLeft / mouse button 0', docs: "On keyboard events matches `event.key === 'ArrowLeft'`; on mouse/pointer events matches primary button (`event.button === 0`)." },
  { name: 'right', group: 'inline', detail: 'inline · ArrowRight / mouse button 2', docs: "On keyboard events matches `event.key === 'ArrowRight'`; on mouse/pointer events matches secondary button (`event.button === 2`)." },
  { name: 'middle', group: 'inline', mouseOnly: true, detail: 'inline · mouse button 1', docs: 'Matches middle mouse button (`event.button === 1`).' },

  // Listener options (DOM only)
  { name: 'capture', group: 'option', domOnly: true, detail: 'DOM listener · { capture: true }', docs: 'Registers the native listener in the capture phase.' },
  { name: 'passive', group: 'option', domOnly: true, detail: 'DOM listener · { passive: true }', docs: 'Marks the native listener passive (cannot be combined with `.prevent`).' },
  { name: 'outside', group: 'runtime', domOnly: true, detail: '@auwla/events · outside clicks', docs: 'Listens on `ownerDocument` in capture phase and fires only for events originating outside this element.' },

  // Runtime timing & lifecycle modifiers (`@auwla/events`)
  { name: 'once', group: 'runtime', detail: '@auwla/events · fire once', docs: 'Fires at most once when reached in the chain, detaching the DOM listener without cancelling downstream timers.' },
  { name: 'debounce', group: 'runtime', timing: true, detail: '@auwla/events · .debounce(wait = 250, options?)', snippet: 'debounce(${1:250})', docs: 'Trailing debounce by default (`wait` ms may be static or reactive). Pending timer cancels automatically on unmount.' },
  { name: 'throttle', group: 'runtime', timing: true, detail: '@auwla/events · .throttle(wait = 250, options?)', snippet: 'throttle(${1:250})', docs: 'Fires at most once per `wait` ms window (`leading: true, trailing: true`). Cancels trailing timer on unmount.' },
  { name: 'cooldown', group: 'runtime', timing: true, detail: '@auwla/events · .cooldown(wait = 250)', snippet: 'cooldown(${1:250})', docs: 'Leading-edge lock: runs immediately, then ignores events for `wait` ms (no trailing call).' },
  { name: 'delay', group: 'runtime', timing: true, detail: '@auwla/events · .delay(wait = 0)', snippet: 'delay(${1:250})', docs: 'Delays every accepted event by `wait` ms. Cancels all pending timers on unmount.' },

  // Runtime actions & guards (`@auwla/events`)
  { name: 'log', group: 'runtime', repeatable: true, detail: '@auwla/events · .log(...args)', snippet: 'log(${1})', docs: 'Logs via `console.log` in both development and production (DX-53). No args logs the event; expressions evaluate at event time.' },
  { name: 'emit', group: 'runtime', repeatable: true, detail: '@auwla/events · .emit(name, detail?, options?)', snippet: 'emit("${1:event}")', docs: 'Dispatches a bubbling, cancelable `CustomEvent` from this element.' },
  { name: 'flag', group: 'runtime', repeatable: true, detail: '@auwla/events · .flag(className, duration?)', snippet: 'flag("${1:active}")', docs: 'Adds `className` while the handler (or its returned Promise) runs, or for at least `duration` ms; cleans up on unmount.' },
  { name: 'sel', group: 'runtime', detail: '@auwla/events · .sel(selector)', snippet: 'sel("${1:.selector}")', docs: 'Passes only when `event.target` itself matches the CSS `selector`.' },
  { name: 'closest', group: 'runtime', detail: '@auwla/events · .closest(selector)', snippet: 'closest("${1:.selector}")', docs: 'Passes when `event.target.closest(selector)` matches an ancestor inside this element.' },
  { name: 'key', group: 'runtime', keyboardOnly: true, detail: '@auwla/events · .key(...keys)', snippet: 'key("${1:Enter}")', docs: 'Passes when `event.key` matches any of the given key strings.' },
];

const KEYBOARD_EVENTS = new Set(['keydown', 'keyup', 'keypress']);
const MOUSE_EVENTS = new Set(['click', 'dblclick', 'doubleclick', 'mousedown', 'mouseup', 'contextmenu', 'auxclick', 'pointerdown', 'pointerup']);
const MODIFIER_MAP = new Map(BUILTIN_MODIFIERS.map((spec) => [spec.name, spec]));

interface TagContext {
  readonly tagName: string;
  readonly intrinsic: boolean;
  readonly atOffset: number;
  readonly eventName: string;
  readonly eventStart: number;
  readonly eventEnd: number;
  readonly kind: 'event' | 'modifier';
  readonly modifierName: string;
  readonly modifierStart: number;
  readonly modifierEnd: number;
  readonly precedingModifiers: readonly string[];
}

function readStyleRanges(source: string): readonly { readonly start: number; readonly end: number }[] {
  try {
    return readStyleBlocks(source, 'editor.auwla', true).blocks;
  } catch {
    return [];
  }
}

/**
 * Scan forward from the start of `source` to `offset`, skipping `<style>` blocks,
 * comments, and string/template literals, to locate the innermost opening tag
 * `<tagName ...` at top-level attribute position. Returns null if `offset` lies
 * inside a string, comment, style block, attribute expression `{…}` / `(…)`, or
 * outside any opening tag.
 */
function findOpeningTagStart(
  source: string,
  offset: number,
  styleRanges: readonly { readonly start: number; readonly end: number }[],
): { readonly tagStart: number; readonly tagName: string } | null {
  interface TagFrame {
    readonly tagStart: number;
    readonly tagName: string;
    braceDepth: number;
    parenDepth: number;
  }

  const stack: TagFrame[] = [];
  const templateBraceDepths: number[] = [];
  let quote: '"' | "'" | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  let globalBraceDepth = 0;
  let styleIndex = 0;

  let i = 0;
  while (i < offset) {
    // Advance past any `<style>` block whose span starts here.
    while (styleIndex < styleRanges.length && styleRanges[styleIndex]!.end <= i) {
      styleIndex++;
    }
    if (styleIndex < styleRanges.length) {
      const range = styleRanges[styleIndex]!;
      if (i >= range.start && i < range.end) {
        if (offset <= range.end) return null;
        i = range.end;
        continue;
      }
    }

    const ch = source[i]!;
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') inLineComment = false;
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    if (quote !== null) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && next === '{') {
        templateBraceDepths.push(globalBraceDepth);
        globalBraceDepth++;
        if (stack.length > 0) {
          stack[stack.length - 1]!.braceDepth++;
        }
        quote = null;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i++;
      continue;
    }

    if (ch === '{') {
      globalBraceDepth++;
      if (stack.length > 0) {
        stack[stack.length - 1]!.braceDepth++;
      }
      i++;
      continue;
    }

    if (ch === '}') {
      globalBraceDepth = Math.max(0, globalBraceDepth - 1);
      if (stack.length > 0 && stack[stack.length - 1]!.braceDepth > 0) {
        stack[stack.length - 1]!.braceDepth--;
      }
      if (templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === globalBraceDepth) {
        templateBraceDepths.pop();
        quote = '`';
      }
      i++;
      continue;
    }

    const top = stack.length > 0 ? stack[stack.length - 1]! : undefined;
    if (top !== undefined) {
      if (ch === '(') {
        top.parenDepth++;
        i++;
        continue;
      }
      if (ch === ')') {
        if (top.parenDepth > 0) top.parenDepth--;
        i++;
        continue;
      }
      if (top.braceDepth === 0 && top.parenDepth === 0) {
        if (ch === '>') {
          stack.pop();
          i++;
          continue;
        }
        i++;
        continue;
      }
    }

    // Outside an opening tag (or inside `{...}` of an attribute expression): detect `<TagName`.
    if (ch === '<' && next !== '/') {
      const prev = i > 0 ? source[i - 1]! : '';
      const precededByValue = /[A-Za-z0-9_$)\]]/.test(prev);
      if (!precededByValue) {
        const match = /^<([A-Za-z_$][\w$.:-]*)(?=[\s/>]|$)/.exec(source.slice(i, offset));
        if (match !== null) {
          stack.push({ tagStart: i, tagName: match[1]!, braceDepth: 0, parenDepth: 0 });
          i += 1 + match[1]!.length;
          continue;
        }
      }
    }

    i++;
  }

  if (quote !== null || inLineComment || inBlockComment || stack.length === 0) {
    return null;
  }

  const top = stack[stack.length - 1]!;
  if (top.braceDepth !== 0 || top.parenDepth !== 0) {
    return null;
  }

  return { tagStart: top.tagStart, tagName: top.tagName };
}

/**
 * Inspect whether `offset` is inside an `@event` name or `.modifier` segment
 * of an opening tag.
 */
function inspectEventContext(source: string, offset: number): TagContext | null {
  if (offset < 1 || offset > source.length) {
    return null;
  }

  const styleRanges = readStyleRanges(source);
  if (styleRanges.some((block) => offset >= block.start && offset <= block.end)) {
    return null;
  }

  const tag = findOpeningTagStart(source, offset, styleRanges);
  if (tag === null) return null;

  const headerEnd = tag.tagStart + 1 + tag.tagName.length;
  if (offset <= headerEnd) return null;

  // Walk backwards from `offset` across identifier/dot/paren-args to locate `@`.
  let scan = offset;
  let depth = 0;
  let atOffset = -1;

  while (scan > headerEnd) {
    scan--;
    const ch = source[scan]!;
    if (ch === ')') {
      depth++;
      continue;
    }
    if (ch === '(') {
      if (depth === 0) return null;
      depth--;
      continue;
    }
    if (depth > 0) continue;
    if (ch === '@') {
      // `@` must start an attribute (after whitespace).
      if (scan > headerEnd && /\s/.test(source[scan - 1]!)) {
        atOffset = scan;
      }
      break;
    }
    if (/[\s=<>/{}]/.test(ch)) {
      break;
    }
  }

  if (atOffset < 0) return null;

  // Parse forward from `atOffset` through the event name and modifier segments.
  const eventStart = atOffset + 1;
  const eventMatch = /^[A-Za-z_$][\w$-]*/.exec(source.slice(eventStart));
  const eventName = eventMatch === null ? '' : eventMatch[0]!;
  const eventEnd = eventStart + eventName.length;
  const intrinsic = /^[a-z]/.test(tag.tagName) && !tag.tagName.includes('.');

  if (offset <= eventEnd) {
    return {
      tagName: tag.tagName,
      intrinsic,
      atOffset,
      eventName,
      eventStart,
      eventEnd,
      kind: 'event',
      modifierName: '',
      modifierStart: offset,
      modifierEnd: offset,
      precedingModifiers: [],
    };
  }

  const precedingModifiers: string[] = [];
  let cursor = eventEnd;
  while (cursor < source.length && source[cursor] === '.') {
    const modStart = cursor + 1;
    const modMatch = /^[A-Za-z_$][\w$]*/.exec(source.slice(modStart));
    const modName = modMatch === null ? '' : modMatch[0]!;
    const modEnd = modStart + modName.length;

    if (offset >= modStart && offset <= modEnd) {
      return {
        tagName: tag.tagName,
        intrinsic,
        atOffset,
        eventName,
        eventStart,
        eventEnd,
        kind: 'modifier',
        modifierName: modName,
        modifierStart: modStart,
        modifierEnd: modEnd,
        precedingModifiers,
      };
    }

    if (modName !== '') {
      precedingModifiers.push(modName);
    }

    cursor = modEnd;
    if (source[cursor] === '(') {
      // Skip balanced `(...)` modifier argument list.
      let argsDepth = 1;
      cursor++;
      let q: string | null = null;
      while (cursor < source.length && argsDepth > 0) {
        const ch = source[cursor]!;
        if (q !== null) {
          if (ch === '\\') cursor++;
          else if (ch === q) q = null;
        } else if (ch === '"' || ch === "'" || ch === '`') {
          q = ch;
        } else if (ch === '(') {
          argsDepth++;
        } else if (ch === ')') {
          argsDepth--;
        }
        cursor++;
      }
      if (offset < cursor) {
        // Cursor is inside modifier arguments, not on a modifier name.
        return null;
      }
    }
  }

  return null;
}

const BIND_ELEMENTS = new Set(['input', 'textarea', 'select']);

/** Describe what `bind` lowers to for a given form tag and opening tag snippet. */
function describeBindForTag(tagName: string, tagText: string): { readonly detail: string; readonly docs: string } {
  if (tagName === 'textarea') {
    return {
      detail: 'two-way bind · value + input (string)',
      docs: 'Two-way binds `<textarea>` `value` on `input`. Lowers inline to `value={target}` and `onInput` with zero runtime imports; updates `target` before any `@input` or `onInput` handler.',
    };
  }
  if (tagName === 'select') {
    const multiple = /\smultiple(?=[\s=/>]|$)/.test(tagText) && !/\smultiple\s*=\s*\{\s*false\s*\}/.test(tagText);
    return multiple
      ? {
        detail: 'two-way bind · selectedOptions + change (string[])',
        docs: 'Two-way binds `<select multiple>` selected option values (`string[]`) on `change`. Updates `target` before any `@change` or `onChange` handler.',
      }
      : {
        detail: 'two-way bind · value + change (string)',
        docs: 'Two-way binds `<select>` `value` on `change`. Updates `target` before any `@change` or `onChange` handler.',
      };
  }
  const typeMatch = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tagText);
  const inputType = (typeMatch?.[1] ?? typeMatch?.[2] ?? '').toLowerCase();
  if (inputType === 'checkbox') {
    return {
      detail: 'two-way bind · checked + change (boolean)',
      docs: 'Two-way binds `<input type="checkbox">` `checked` (`boolean`) on `change`. Updates `target` before any `@change` or `onChange` handler.',
    };
  }
  if (inputType === 'radio') {
    return {
      detail: 'two-way bind · checked (target === value) + change',
      docs: 'Two-way binds `<input type="radio" value="…">` to `checked={target === value}` and assigns `target = value` on `change`.',
    };
  }
  if (inputType === 'number') {
    return {
      detail: 'two-way bind · value + input (number)',
      docs: 'Two-way binds `<input type="number">` via `valueAsNumber` (`number`; `NaN` when cleared, rendered as `""`). Updates `target` before any `@input` or `onInput` handler.',
    };
  }
  if (inputType === 'range') {
    return {
      detail: 'two-way bind · value + input (number)',
      docs: 'Two-way binds `<input type="range">` via `valueAsNumber` (`number`) on `input`. Updates `target` before any `@input` or `onInput` handler.',
    };
  }
  return {
    detail: 'two-way bind · value + input (string)',
    docs: 'Two-way binds form control state automatically (`value`/`checked` + `input`/`change`). Lowers inline with zero runtime imports and updates `target` before any `@input`/`@change` handler.',
  };
}

/**
 * Scan forward from `tagStart` (`<`) to the matching top-level `>` of the opening
 * tag, skipping quoted strings, template literals, comments, and `{...}`/`(...)`
 * attribute expressions so `>` inside strings like `placeholder="a > b"` never
 * truncates the opening tag.
 */
function findOpeningTagEnd(source: string, tagStart: number): number {
  const templateBraceDepths: number[] = [];
  let quote: '"' | "'" | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  let braceDepth = 0;
  let parenDepth = 0;

  let i = tagStart + 1;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (quote !== null) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && next === '{') {
        templateBraceDepths.push(braceDepth);
        braceDepth++;
        quote = null;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      if (templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === braceDepth) {
        templateBraceDepths.pop();
        quote = '`';
      }
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }
    if (braceDepth === 0 && parenDepth === 0 && ch === '>') {
      return i + 1;
    }
    i++;
  }
  return source.length;
}

/** Check whether `offset` is at an attribute-name position on `<input>`, `<textarea>`, or `<select>` for `bind`. */
function inspectBindContext(
  source: string,
  offset: number,
  forHover: boolean,
): { readonly tagName: string; readonly tagStart: number; readonly tagEnd: number; readonly start: number; readonly end: number } | null {
  if (offset < 1 || offset > source.length) return null;
  const styleRanges = readStyleRanges(source);
  if (styleRanges.some((block) => offset >= block.start && offset <= block.end)) return null;

  const tag = findOpeningTagStart(source, offset, styleRanges);
  if (tag === null || !BIND_ELEMENTS.has(tag.tagName)) return null;

  const headerEnd = tag.tagStart + 1 + tag.tagName.length;
  if (offset <= headerEnd) return null;

  // Locate the identifier word around/before `offset`.
  let wordStart = offset;
  while (wordStart > headerEnd && /[A-Za-z0-9_$-]/.test(source[wordStart - 1]!)) {
    wordStart--;
  }
  let wordEnd = offset;
  while (wordEnd < source.length && /[A-Za-z0-9_$-]/.test(source[wordEnd]!)) {
    wordEnd++;
  }

  // Must start an attribute name (immediately preceded by whitespace).
  if (wordStart <= headerEnd || !/\s/.test(source[wordStart - 1]!)) {
    return null;
  }

  const tagEnd = findOpeningTagEnd(source, tag.tagStart);
  const word = source.slice(wordStart, forHover ? wordEnd : offset);
  if (forHover) {
    if (word !== 'bind') return null;
    const after = source[wordEnd];
    if (after !== undefined && after !== '=' && !/[\s/>]/.test(after)) return null;
    return { tagName: tag.tagName, tagStart: tag.tagStart, tagEnd, start: wordStart, end: wordEnd };
  }

  // Completion: only offer `bind` when typing a prefix of `bind` (or right after whitespace)
  // and the tag doesn't already have another `bind=` attribute before or after the cursor.
  if (word !== '' && !'bind'.startsWith(word)) return null;
  const beforeWord = source.slice(tag.tagStart, wordStart);
  const afterWord = source.slice(wordEnd, tagEnd);
  if (/\sbind(?=\s*=)/.test(beforeWord) || /\sbind(?=\s*=)/.test(afterWord)) return null;
  return { tagName: tag.tagName, tagStart: tag.tagStart, tagEnd, start: wordStart, end: offset };
}

/**
 * Built-in `@event` name, `.modifier`, and `bind` attribute completions at UTF-16 `offset`.
 * Returns `null` outside `@event` and form-control `bind` attribute positions.
 */
export function eventCompletionsAt(source: string, offset: number): EventCompletionResult | null {
  const ctx = inspectEventContext(source, offset);
  if (ctx === null) {
    const bindCtx = inspectBindContext(source, offset, false);
    if (bindCtx === null) return null;
    const tagText = source.slice(bindCtx.tagStart, bindCtx.tagEnd);
    if (/\stype\s*=\s*(?:"file"|'file')/i.test(tagText)) return null;
    const info = describeBindForTag(bindCtx.tagName, tagText);
    const hasEquals = source[offset] === '=';
    return {
      kind: 'attribute',
      items: [{
        label: 'bind',
        kind: 'modifier',
        detail: info.detail,
        documentation: info.docs,
        insertText: hasEquals ? 'bind' : 'bind=${1:value}',
        snippet: !hasEquals,
        replaceRange: [bindCtx.start, bindCtx.end],
        sortText: '00_00_bind',
      }],
    };
  }

  if (ctx.kind === 'event') {
    const replaceRange: [number, number] = [ctx.eventStart, offset];
    const items: EventCompletionItem[] = COMMON_EVENTS.map((ev, index) => ({
      label: ev.name,
      kind: 'event',
      detail: `@${ev.name} · ${ev.eventType}`,
      documentation: ev.docs,
      insertText: ev.name,
      snippet: false,
      replaceRange,
      sortText: `00_${String(index).padStart(2, '0')}_${ev.name}`,
    }));
    return { kind: 'event', items };
  }

  const eventLower = ctx.eventName.toLowerCase();
  const isKeyboard = KEYBOARD_EVENTS.has(eventLower);
  const isMouse = MOUSE_EVENTS.has(eventLower);
  const used = new Set(ctx.precedingModifiers);
  const hasTiming = ctx.precedingModifiers.some((name) => MODIFIER_MAP.get(name)?.timing === true);
  const hasPassive = used.has('passive');
  const hasPrevent = used.has('prevent');
  const hasFollowingParen = source[offset] === '(';
  const replaceRange: [number, number] = [ctx.modifierStart, offset];

  const items: EventCompletionItem[] = [];
  for (const [index, mod] of BUILTIN_MODIFIERS.entries()) {
    if (!ctx.intrinsic && mod.domOnly) continue;
    if (!mod.repeatable && used.has(mod.name)) continue;
    if (hasPassive && mod.name === 'prevent') continue;
    if (hasPrevent && mod.name === 'passive') continue;
    if (hasTiming && mod.dispatch) continue;
    if (mod.keyboardOnly && !isKeyboard && eventLower !== '') continue;
    if (mod.mouseOnly && !isMouse && eventLower !== '') continue;

    const { detail, docs } = aboutModifier(mod, eventLower);

    const useSnippet = mod.snippet !== undefined && !hasFollowingParen;
    // Prioritize keyboard keys on keyboard events and common dispatch/timing modifiers first.
    // Prefix with `00_`/`01_`/`02_` so built-ins strictly sort before TypeScript's `11`/`15`/`16`.
    const tier = isKeyboard && mod.keyboardOnly ? '00' : mod.group === 'inline' ? '01' : '02';
    items.push({
      label: mod.name,
      kind: 'modifier',
      detail,
      documentation: docs,
      insertText: useSnippet ? mod.snippet! : mod.name,
      snippet: useSnippet,
      replaceRange,
      sortText: `${tier}_${String(index).padStart(2, '0')}_${mod.name}`,
    });
  }

  return { kind: 'modifier', items };
}

/**
 * What the editor says of a modifier on this event. `.left` and `.right` are an arrow key on `@keydown` and a mouse button on
 * `@click`, so it says the one that counts here.
 */
function aboutModifier(mod: { readonly name: string; readonly detail: string; readonly docs: string }, event: string): { readonly detail: string; readonly docs: string } {
  if (mod.name !== 'left' && mod.name !== 'right') {
    return mod;
  }
  const isLeft = mod.name === 'left';
  if (KEYBOARD_EVENTS.has(event)) {
    const key = isLeft ? 'ArrowLeft' : 'ArrowRight';
    return { detail: `inline · event.key === '${key}'`, docs: `Runs only for the ${mod.name} arrow key. On a mouse event it is the ${mod.name} button.` };
  }
  return { detail: `inline · event.button === ${isLeft ? 0 : 2}`, docs: `Runs only for the ${mod.name} mouse button. On \`@keydown\` it is the ${mod.name} arrow key.` };
}

export interface LspCompletionLike {
  readonly label: string;
  readonly kind?: number;
  sortText?: string;
  readonly labelDetails?: { readonly description?: string };
  readonly data?: {
    readonly source?: string;
    readonly autoImport?: { readonly moduleSpecifier?: string };
  };
}

/**
 * Filter TypeScript 7.1 LSP completions when the cursor is inside an `@event`
 * name or `.modifier` chain so the popup shows built-in modifiers and real
 * user-defined custom modifiers instead of 1,000+ DOM globals and internal
 * workspace auto-imports.
 *
 * Returns `null` when `offset` is not in an `@event` position (leaving TS
 * completions untouched).
 */
export function filterEventLspCompletions<T extends LspCompletionLike>(
  source: string,
  offset: number,
  items: readonly T[],
): T[] | null {
  const ctx = eventCompletionsAt(source, offset);
  if (ctx === null || ctx.kind === 'attribute') {
    return null;
  }
  if (ctx.kind === 'event') {
    return [];
  }

  const builtinNames = new Set(ctx.items.map((item) => item.label));
  const kept: T[] = [];
  for (const item of items) {
    // Drop compiler-internal names and TS keywords (`CompletionItemKind.Keyword = 14`).
    if (item.label.startsWith('_$aw_') || item.kind === 14) continue;

    const moduleSpecifier = item.data?.autoImport?.moduleSpecifier
      ?? item.data?.source
      ?? item.labelDetails?.description;
    const isAutoImport = item.data?.autoImport !== undefined || item.sortText === '16';

    if (isAutoImport) {
      // Only allow auto-imports from relative/app-local modules (never framework internals
      // like `@auwla/data/internal` or `@auwla/compiler`), and avoid duplicating built-ins.
      if (builtinNames.has(item.label)) continue;
      if (moduleSpecifier === undefined || !/^(?:\.\.?\/|#|~\/)/.test(moduleSpecifier)) continue;
      kept.push({ ...item, sortText: `04_${item.label}` });
      continue;
    }

    // Keep local in-scope bindings (`sortText === '11'` in TS 7.1), dropping the 1,000+
    // global lib entries (`15` / `z15`: `Array`, `window`, `HTMLDivElement`, ...).
    if (item.sortText === '11') {
      kept.push({ ...item, sortText: `03_${item.label}` });
    }
  }
  return kept;
}

/**
 * Hover documentation for built-in `@event` modifiers at UTF-16 `offset`.
 * Returns `null` for custom modifiers or built-in names shadowed in lexical scope,
 * letting TypeScript's native hover display the local binding's signature instead.
 */
export function eventHoverAt(source: string, offset: number): EventHoverResult | null {
  const ctx = inspectEventContext(source, offset);
  if (ctx === null) {
    const bindCtx = inspectBindContext(source, offset, true);
    if (bindCtx === null) return null;
    const tagText = source.slice(bindCtx.tagStart, bindCtx.tagEnd);
    const info = describeBindForTag(bindCtx.tagName, tagText);
    return {
      range: [bindCtx.start, bindCtx.end],
      markdown: [
        `\`bind\` on \`<${bindCtx.tagName}>\` — **${info.detail}**`,
        '',
        info.docs,
      ].join('\n'),
    };
  }
  if (ctx.kind !== 'modifier' || ctx.modifierName === '') {
    return null;
  }

  const spec = MODIFIER_MAP.get(ctx.modifierName);
  if (spec === undefined) {
    return null;
  }

  // If this built-in runtime modifier name is shadowed by a local binding in scope,
  // defer hover to TypeScript so the author sees their own function's type.
  if (RUNTIME_EVENT_MODIFIERS.has(spec.name)) {
    try {
      const normalized = normalizeForChecking(source, 'editor.auwla');
      const parsed = parseModule(normalized.code);
      const shadowed = findShadowedModifiers(
        parsed.program,
        normalized.mappings,
        [{ at: ctx.atOffset, candidates: [spec.name] }],
        new Set([spec.name]),
      );
      if (shadowed.get(ctx.atOffset)?.has(spec.name)) {
        return null;
      }
    } catch {
      // Fall through to built-in hover when surrounding markup is incomplete.
    }
  }

  const origin = spec.group === 'inline'
    ? 'Compiled inline (zero runtime import)'
    : spec.group === 'option'
      ? 'Native DOM `addEventListener` option via `@auwla/events`'
      : 'Auto-imported from `@auwla/events` (overridden if a binding of the same name is in scope)';

  const { detail, docs } = aboutModifier(spec, ctx.eventName.toLowerCase());
  const markdown = [
    `\`@${ctx.eventName}.${spec.name}\` — **${detail}**`,
    '',
    docs,
    '',
    `_${origin}_`,
  ].join('\n');

  return {
    range: [ctx.modifierStart, ctx.modifierEnd],
    markdown,
  };
}
