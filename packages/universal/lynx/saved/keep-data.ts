/** Joins the data an app has shown before (`saved-data.ts`) to its page: the network, and the app going behind another. */
import { getExtensionStore, onCommitFinished } from '@auwla/runtime';
import { watchResponses } from '../network/main-thread';
import { pageDocument } from '../window/document';
import { isSignInChange, SavedData, type KeptRuntime, type SavedPlace } from './saved-data';

/** This build of the app (`src/build/native-build.ts`). */
declare const __AUWLA_BUILD__: string;

/** The part of the data runtime that ends a server's stream, where the data layer has it for a page's own script. */
const stream = getExtensionStore<{ endStream?(): void }>('aw:data-runtime-active', () => ({}));

/** What the page's entry gives for it. */
export interface KeptApp {
  readonly runtime: () => Pick<KeptRuntime, 'serializeState' | 'restoreState'>;
  /** `reloadData` of `@auwla/data`. */
  readonly reload: () => void;
  /** `answerText` and `rememberAnswer` of `@auwla/data/internal`. */
  readonly textOf: KeptRuntime['textOf'];
  readonly remember: KeptRuntime['remember'];
  /** The version of the data that the app names (`keepData` in `native.config.ts`), or 1. */
  readonly version: number;
}

export function keepData(app: KeptApp, place: SavedPlace): SavedData {
  const runtime = app.runtime();
  const data = new SavedData({
    serializeState: () => runtime.serializeState(),
    restoreState: (state) => runtime.restoreState(state),
    endStream: () => stream.endStream?.(),
    reload: app.reload,
    textOf: app.textOf,
    remember: app.remember,
  }, place, {
    source: `${app.version} ${(globalThis as { readonly location?: { readonly origin: string } }).location?.origin}`,
    build: __AUWLA_BUILD__,
  });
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

  data.onClose = onCommitFinished((failed) => {
    if (failed) {
      // Not in the middle of the update that failed.
      setTimeout(() => data.failed(), 0);
    }
  });

  // The phone may end an app that is behind another without a word.
  pageDocument.addEventListener('visibilitychange', () => {
    if (pageDocument.hidden) {
      data.save();
    }
  });
  return data;
}
