import { GlobalRegistrator } from '@happy-dom/global-registrator';
import './setup';

// Keep Bun's network, multipart, WebSocket, and timer implementations, including native fake timers.
const native = Object.fromEntries([
  'fetch', 'Request', 'Response', 'Headers', 'FormData', 'Blob', 'File', 'WebSocket',
  'AbortController', 'AbortSignal',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)!]));

GlobalRegistrator.register({ url: 'http://localhost:3000' });
const DomFormData = globalThis.FormData as unknown as new (form?: unknown, submitter?: unknown) => Iterable<[string, unknown]>;
Object.defineProperties(globalThis, native);

/**
 * Bun's `FormData` ignores a form given to its constructor, so `new FormData(form)` was empty and a
 * `$forms` submit sent no fields (found by `adopt.test.ts`, 2026-12-11). This one stays Bun's, for
 * requests and multipart, and reads a form's fields through happy-dom's, as a browser's does.
 */
const NativeFormData = globalThis.FormData;
class FormData extends NativeFormData {
  constructor(form?: unknown, submitter?: unknown) {
    super();
    if (form === undefined || form === null) return;
    for (const [name, value] of new DomFormData(form, submitter ?? undefined)) {
      this.append(name, typeof value === 'string' ? value : new File([value as Blob], (value as File).name ?? 'blob'));
    }
  }
}
Object.defineProperty(globalThis, 'FormData', { ...native.FormData, value: FormData });
