/** Each app's compiled entry (`build/build-apps.ts`) exports its root component. */
declare module '*.auwla' {
  type NativeNode = import('./native-tree').NativeNode;

  export function App(id: string, parent: string | null): NativeNode;
}
