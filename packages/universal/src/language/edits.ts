export interface Insertion {
  readonly at: number;
  readonly text: string;
}

interface PlacedInsertion extends Insertion {
  readonly start: number;
  readonly end: number;
}

/** Track insertions without replacing any of the author's characters. */
export function insertText(source: string, insertions: Insertion[]) {
  insertions.sort((left, right) => left.at - right.at);

  const parts: string[] = [];
  const placed: PlacedInsertion[] = [];
  let from = 0;
  let added = 0;

  for (const insertion of insertions) {
    const start = insertion.at + added;
    const end = start + insertion.text.length;
    placed.push({ ...insertion, start, end });

    parts.push(source.slice(from, insertion.at), insertion.text);
    from = insertion.at;
    added += insertion.text.length;
  }

  parts.push(source.slice(from));
  const code = parts.join('');

  return {
    code,
    original(offset: number): number {
      offset = Math.min(offset, code.length);
      let low = 0;
      let high = placed.length;

      while (low < high) {
        const middle = (low + high) >>> 1;
        if (placed[middle]!.start <= offset) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }

      const previous = placed[low - 1];
      if (previous === undefined) {
        return offset;
      }

      return previous.at + Math.max(0, offset - previous.end);
    },
  };
}
