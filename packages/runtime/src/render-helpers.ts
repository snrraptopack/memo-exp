/**
 * Auxiliary render-value helpers (`convertShown`, `fuseText`, `disposeFused`, `routeSlots`).
 *
 * Kept separate from `render-value.ts` so apps not using text fusion, object-to-string
 * conversion tracking, or multi-route slot runs tree-shake them cleanly.
 */
import { isRenderablePage } from './page-bridge';
import { RenderValue } from './render-capture';
import {
  createIndexedValueSlot,
  presentationOf,
  routeSlot,
  type RenderOwner,
  type ValueSlot,
} from './render-value';
import { joinText, setTextData } from './setters';

/**
 * What a text site shows, every value the slot would turn into text already turned
 * (`compiler/src/core/resolve/conversions.ts`).
 */
export function convertShown(value: unknown): unknown {
  return convertShownIn(value, null);
}

function convertShownIn(value: unknown, open: Set<unknown[]> | null): unknown {
  if (typeof value !== 'function' && (typeof value !== 'object' || value === null)) return value;
  if (Array.isArray(value)) {
    if (open?.has(value) === true) return value;
    (open ??= new Set()).add(value);
    const shown: unknown[] = [];
    const length = value.length;
    for (let index = 0; index < length; index++) shown.push(convertShownIn(value[index], open));
    open.delete(value);
    return shown;
  }
  if (RenderValue.read(value) !== undefined || presentationOf(value) !== undefined) return value;
  return isRenderablePage(value) ? value : String(value);
}

/**
 * Adjacent children sharing one text node (`compiler/src/optimize/text-fusion.ts`).
 * While every part is text they are one string. The first part that is an object
 * expands the node into one value slot per part, for good: returned as `fused`.
 */
export function fuseText(
  fused: readonly ValueSlot[] | null,
  text: Text,
  parts: readonly unknown[],
  owner: RenderOwner,
): readonly ValueSlot[] | null {
  if (fused === null) {
    if (!parts.some((part) => part !== null && typeof part === 'object')) {
      setTextData(text, joinText(parts));
      return null;
    }
    const parent = text.parentNode!;
    const after = text.nextSibling;
    text.data = '';
    const slots = [createIndexedValueSlot(text, owner)];
    for (let index = 1; index < parts.length; index++) {
      const anchor = text.ownerDocument.createTextNode('');
      parent.insertBefore(anchor, after);
      slots.push(createIndexedValueSlot(anchor, owner));
    }
    fused = slots;
  }
  fused.forEach((slot, index) => slot.write(parts[index]));
  return fused;
}

const noSlots: readonly ValueSlot[] = Object.freeze([]);

/** Dispose an expanded site; it writes nothing from now on. */
export function disposeFused(fused: readonly ValueSlot[] | null): readonly ValueSlot[] {
  fused?.forEach((slot) => slot.dispose());
  return noSlots;
}

/**
 * A run of route regions side by side (`compiler/src/core/emit/route-runs.ts`): a `routeSlot`
 * for each row, whose placeholder is the next sibling of the one before.
 */
export function routeSlots<Row>(
  first: Text,
  owner: RenderOwner,
  eager: boolean,
  rows: readonly Row[],
  read: (row: Row, index: number) => unknown,
  release?: (row: Row, index: number) => void,
): { update(): void; dispose(): void } {
  let text = first;
  const texts = rows.map(() => [text, text = text.nextSibling as Text][0]!);
  const slots = texts.map((at, index) => routeSlot(at, owner, eager, () => read(rows[index]!, index)));
  return {
    update: () => slots.forEach((slot) => slot.update()),
    dispose: () => slots.forEach((slot, index) => {
      release?.(rows[index]!, index);
      slot.dispose();
    }),
  };
}
