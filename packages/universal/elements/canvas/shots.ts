/**
 * The background thread's part of `offscreen.ts`: it asks Lynx for the picture of an element.
 *
 * The page's own thread must not. Lynx answers a `takeScreenshot` from the thread that made the picture ("lynx.clay.io",
 * Lynxtron 0.0.34), and runs the page's callback right there, while the page's own thread runs the app. Two threads in
 * one JavaScript engine damage its memory: now and then the window crashed, or stood still for good. Asked from here,
 * Lynx hands the answer over to this thread, and the page gets it as a message.
 */
declare const lynx: { createSelectorQuery(): SelectorQuery };

interface SelectorQuery {
  select(selector: string): {
    invoke(call: {
      readonly method: string;
      readonly params: object;
      success(result: { readonly data?: string } | undefined): void;
      fail(): void;
    }): { exec(): void };
  };
}

/** Which element, by its `id` for Lynx. */
export interface ShotWanted {
  readonly name: string;
}

/** The PNG of an element, as an address. Undefined while it is not on the screen yet. */
export function takeShot({ name }: ShotWanted): Promise<string | undefined> {
  return new Promise((resolve) => {
    lynx.createSelectorQuery().select(`#${name}`).invoke({
      method: 'takeScreenshot',
      params: { format: 'png', scale: 1 },
      success: (result) => resolve(result?.data),
      fail: () => resolve(undefined),
    }).exec();
  });
}
