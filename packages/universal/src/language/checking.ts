import type { NormalizedSource } from '@auwla/jsx-plus/checking-project';
import { insertText, type Insertion } from './edits.ts';
import { webComponents } from '../web.ts';

type Mapping = NormalizedSource['mappings'][number];

function shiftedMappings(mappings: readonly Mapping[], insertions: readonly Insertion[]): Mapping[] {
  const result: Mapping[] = [];
  let index = 0;
  let shift = 0;

  for (const mapping of mappings) {
    const [start, end] = mapping.generated;
    let cursor = start;

    // An EOF anchor belongs before any component declarations appended there.
    while (index < insertions.length && insertions[index]!.at < start) {
      shift += insertions[index++]!.text.length;
    }

    for (; index < insertions.length && insertions[index]!.at < end; index++) {
      const { at, text } = insertions[index]!;
      if (at > cursor) {
        result.push(copySpan(mapping, cursor, at, shift));
        cursor = at;
      }
      shift += text.length;
    }

    result.push(copySpan(mapping, cursor, end, shift));
  }

  return result;
}

function copySpan(mapping: Mapping, start: number, end: number, shift: number): Mapping {
  const authored = mapping.authored[0] + start - mapping.generated[0];
  return {
    ...mapping,
    generated: [start + shift, end + shift],
    authored: [authored, authored + end - start],
  };
}

export function projectUniversalWeb(normalized: NormalizedSource): NormalizedSource {
  const insertions = webComponents.insert(normalized.code, true);
  if (insertions.length === 0) {
    return normalized;
  }

  // Keep mappings on the original tag names, props and child expressions.
  // Synthetic identifier prefixes and component definitions are never editable.
  const { code } = insertText(normalized.code, insertions);
  return {
    ...normalized,
    code,
    mappings: shiftedMappings(normalized.mappings, insertions),
  };
}
