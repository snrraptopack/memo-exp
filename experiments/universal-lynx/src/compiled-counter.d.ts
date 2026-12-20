declare module '*.__lynx.js' {
  type NativeRoot = ReturnType<typeof import('./counter-runtime').cloneTemplate>;

  export function Counter(id: string, parent: string | null): NativeRoot;
}
