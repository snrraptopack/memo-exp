/** Joins the data an app has shown before (`saved-data.ts`) to its page: the network, and the app going behind another. */
import { getExtensionStore } from '@auwla/runtime';
import { watchResponses } from '../network/main-thread';
import { isSignInChange, SavedData, type KeptRuntime, type SavedPlace } from './saved-data';

/** The build of the app, which the data it saves is only for (`src/build/native-build.ts`), together with the server. */
declare const __AUWLA_BUILD__: string;

/** The part of the data runtime that ends a server's stream, where the data layer has it for a page's own script. */
const stream = getExtensionStore<{ endStream?(): void }>('aw:data-runtime-active', () => ({}));

export function keepData(runtime: Omit<KeptRuntime, 'endStream'>, place: SavedPlace): SavedData {
  const data = new SavedData({
    serializeState: () => runtime.serializeState(),
    restoreState: (state) => runtime.restoreState(state),
    endStream: () => stream.endStream?.(),
  }, place, `${__AUWLA_BUILD__} ${(globalThis as { readonly location?: { readonly origin: string } }).location?.origin}`);
  data.open();

  watchResponses((request, part) => {
    if (isSignInChange(request, part)) {
      data.forget();
    }
    if (part.kind === 'head' && request.method === 'GET' && part.status >= 400 && part.status < 500) {
      data.wasRefused();
    }
    if (part.kind === 'end' || part.kind === 'chunk') {
      data.heard();
    }
  });

  // The phone may end an app that is behind another without a word.
  const page = (globalThis as unknown as { __auwlaDocument: EventTarget & { readonly hidden: boolean } }).__auwlaDocument;
  page.addEventListener('visibilitychange', () => {
    if (page.hidden) {
      data.save();
    }
  });
  return data;
}
