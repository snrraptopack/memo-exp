/** Thread flags are defined by the Lynx Rsbuild plugin. */
declare const __MAIN_THREAD__: boolean;
declare const __BACKGROUND__: boolean;

/** The desktop smoke test sends its result through Lynxtron's built-in bridge. */
declare const NativeModules: {
  readonly bridge?: { send(channel: string, value: unknown): void };
};
