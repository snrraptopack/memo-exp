declare module '*.auwla' {
  type NativeRoot = ReturnType<typeof import('./counter-runtime').cloneTemplate>;

  export function App(id: string, parent: string | null): NativeRoot;
}
