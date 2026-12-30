export function syncSystemBars() {}
export function holdSystemBars(_colour: string) { return () => {}; }
export function topColour(background: string, fallback = '#000000') {
  return /#[0-9a-f]{3,8}\b/i.exec(background)?.[0] ?? fallback;
}
