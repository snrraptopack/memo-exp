/**
 * Source-aware wrapper for statically known compiled components (`<Row {...props} />`).
 *
 * Kept separate from `source-presentation.ts` so compiled components in source-bearing
 * files do not pull in `createComponentValue`, `hostProgram`, `dom-props.ts`, `refs.ts`,
 * `leave.ts`, or `createSuspendedSourceValue`.
 */
import { createCompiledValue } from '@auwla/runtime';
import {
  consumeSourceWaiting,
  presentSourceValue,
  readSourceValue,
  WaitingSourceInputs,
  waitingSourceInputs,
  type SourcePresentation,
} from './source-readiness';

/** Statically known compiled component called in a file with sources. */
export function createSourceCompiledValue(
  callee: Function,
  props: Record<PropertyKey, unknown>,
  key?: unknown,
  policy?: SourcePresentation,
  bounded = false,
): unknown {
  for (const name in props) {
    const value = props[name];
    if (typeof value === 'object' && value !== null && value instanceof WaitingSourceInputs) {
      consumeSourceWaiting(value);
    }
  }

  const rawKey = key === undefined ? props.key : key;
  if (rawKey === undefined || (typeof rawKey !== 'object' && typeof rawKey !== 'function')) {
    return createCompiledValue(callee, props, rawKey, policy, bounded);
  }

  const keyWaiting = waitingSourceInputs([rawKey]);
  if (keyWaiting !== undefined) {
    return presentSourceValue(keyWaiting, policy);
  }

  return createCompiledValue(callee, props, readSourceValue(rawKey), policy, bounded);
}
