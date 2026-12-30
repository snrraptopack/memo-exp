/**
 * Wire-format live stamps (`x-aw-updates` header and SSE stamp frames).
 *
 * Kept separate from `live-protocol.ts` so ordinary `$fetch` mutations can parse
 * `x-aw-updates` without pulling in `LiveProtection` or `live-diagnostics.ts`.
 */
export interface LiveStamp {
  epoch: string;
  key: string;
  revision: number;
  /**
   * From a server whose app has a bus (several instances): the revisions of other instances whose
   * changes this read includes, by their epoch (`server/live.ts`, `LiveHub.covers`).
   */
  covers?: Readonly<Record<string, number>>;
}

export function liveStamp(value: unknown): LiveStamp | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.epoch === 'string' && typeof record.key === 'string' &&
    typeof record.revision === 'number' && Number.isSafeInteger(record.revision) && record.revision >= 0
    ? record as unknown as LiveStamp : undefined;
}

export function updateStamps(header: string | null): LiveStamp[] {
  if (header === null) return [];
  try {
    const parsed: unknown = JSON.parse(header);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap(value => { const stamp = liveStamp(value); return stamp ? [stamp] : []; });
  } catch { return []; }
}
