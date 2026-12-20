import type { TextOrigin } from '@auwla/compiler';
import type { TagRange } from './resolve.ts';

export interface TagEdit extends TagRange {
  readonly alias: string;
}

interface ReplacedTag extends TagEdit {
  readonly outputStart: number;
  readonly outputEnd: number;
}

export function rewriteTags(source: string, edits: TagEdit[]): { readonly code: string; readonly origin: TextOrigin } {
  edits.sort((left, right) => left.start - right.start);

  const parts: string[] = [];
  const replaced: ReplacedTag[] = [];
  let start = 0;
  let length = 0;

  for (const edit of edits) {
    const before = source.slice(start, edit.start);
    const outputStart = length + before.length;
    const outputEnd = outputStart + edit.alias.length;

    parts.push(before, edit.alias);
    replaced.push({ ...edit, outputStart, outputEnd });
    length = outputEnd;
    start = edit.end;
  }

  parts.push(source.slice(start));
  const code = parts.join('');

  return {
    code,
    origin: {
      original(offset) {
        // The renderer definitions are appended after authored code.
        offset = Math.min(offset, code.length);
        let low = 0;
        let high = replaced.length;

        while (low < high) {
          const middle = (low + high) >>> 1;
          if (replaced[middle]!.outputStart <= offset) {
            low = middle + 1;
          } else {
            high = middle;
          }
        }

        const previous = replaced[low - 1];
        if (previous === undefined) {
          return offset;
        }

        if (offset < previous.outputEnd) {
          return Math.min(previous.end - 1, previous.start + offset - previous.outputStart);
        }

        return previous.end + offset - previous.outputEnd;
      },
    },
  };
}
