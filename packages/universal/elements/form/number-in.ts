/** The number written in an attribute, or `otherwise`. */
export function numberIn(text: string | null, otherwise: number): number {
  const number = text === null || text.trim() === '' ? Number.NaN : Number(text);
  return Number.isFinite(number) ? number : otherwise;
}
