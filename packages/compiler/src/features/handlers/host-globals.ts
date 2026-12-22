/**
 * The globals a browser or a JavaScript engine defines (`foreign-values.ts`). A program's
 * unresolved name outside this list was put there by other code: a third-party script (`$`,
 * `Stripe`, a `makeBox` factory), a package's side effect, code run from text. What it holds is
 * foreign code's, and so is what calling it makes.
 *
 * Built-ins here can still return host objects with accessors (`document.body`), but those
 * accessors never change program state, so their values are not foreign.
 */

/** ECMAScript's globals, and the host functions every browser and server runtime has. */
const NAMES = new Set([
  // Values and functions.
  'undefined', 'NaN', 'Infinity', 'globalThis', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
  // Constructors and namespaces.
  'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Math', 'JSON',
  'Date', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Promise',
  'Proxy', 'Reflect', 'Intl', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Atomics', 'Iterator',
  'AsyncIterator', 'AggregateError', 'Temporal', 'Error',
  // Host functions.
  'structuredClone', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'setImmediate', 'clearImmediate', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'fetch', 'atob', 'btoa', 'alert', 'confirm', 'prompt', 'reportError',
  'getComputedStyle', 'getSelection', 'matchMedia', 'scroll', 'scrollTo', 'scrollBy', 'open', 'close', 'focus', 'blur', 'stop', 'print', 'postMessage',
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'createImageBitmap',
  // Host objects.
  'window', 'self', 'document', 'navigator', 'location', 'history', 'screen', 'console', 'performance',
  'crypto', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'customElements', 'visualViewport',
  'origin', 'isSecureContext', 'devicePixelRatio', 'innerWidth', 'innerHeight', 'outerWidth', 'outerHeight',
  'scrollX', 'scrollY', 'pageXOffset', 'pageYOffset', 'name', 'frames', 'parent', 'top', 'opener', 'length',
  'status', 'closed', 'event', 'external', 'speechSynthesis', 'trustedTypes', 'scheduler',
  // Host constructors without a family suffix.
  'URL', 'URLSearchParams', 'URLPattern', 'Headers', 'Request', 'Response', 'FormData', 'Blob', 'File',
  'FileList', 'FileReader', 'TextEncoder', 'TextDecoder', 'TextEncoderStream', 'TextDecoderStream',
  'AbortController', 'AbortSignal', 'EventTarget', 'BroadcastChannel', 'MessageChannel', 'MessagePort',
  'Worker', 'SharedWorker', 'WebSocket', 'EventSource', 'Image', 'Audio', 'Option', 'Path2D', 'ImageData',
  'ImageBitmap', 'OffscreenCanvas', 'Notification', 'Range', 'Selection', 'TreeWalker', 'NodeFilter',
  'NodeIterator', 'XPathEvaluator', 'XMLSerializer', 'DOMParser', 'XMLHttpRequest', 'Node', 'NodeList',
  'Text', 'Comment', 'Attr', 'CharacterData', 'DocumentFragment', 'ShadowRoot', 'Location', 'History',
  'Navigator', 'Screen', 'Storage', 'Crypto', 'SubtleCrypto', 'CryptoKey', 'Cache', 'CacheStorage',
  'ReadableStream', 'WritableStream', 'TransformStream', 'ByteLengthQueuingStrategy',
  'CountQueuingStrategy', 'CompressionStream', 'DecompressionStream', 'IntersectionObserver',
  'ResizeObserver', 'MutationObserver', 'PerformanceObserver', 'ReportingObserver', 'Geolocation',
  'Clipboard', 'ClipboardItem', 'FontFace', 'Lock', 'LockManager', 'Permissions', 'Touch', 'TouchList',
  'DataTransfer', 'DataTransferItem', 'Gamepad', 'VisualViewport', 'CanvasGradient', 'CanvasPattern',
  'TimeRanges', 'ValidityState', 'Window', 'Document',
  // Server runtimes, for code the compiler also builds for the server.
  'process', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'global', 'Bun', 'Deno',
  // The framework's own compiler-owned globals (`src/jsx-types.ts`, `core/resolve/ambient.ts`).
  '$fetch', '$read', '$track', '$forms', '$routed', '$snapshot', '$id', '$effect', '$cleanup',
]);

/**
 * Host constructor families by name: DOM nodes and elements, events, errors, typed arrays,
 * Web API groups (`HTMLInputElement`, `KeyboardEvent`, `TypeError`, `Uint8Array`, `CSSStyleSheet`).
 */
const FAMILIES = /^(?:HTML|SVG|MathML|CSS|DOM|Web(?:GL|GPU|Kit|Transport|Socket)?|RTC|Media|Audio|Video|Speech|XR|Gamepad|Performance|Payment|Credential|Push|Service|Background|Navigation)[A-Z]\w*$|^[A-Z][A-Za-z]*(?:Event|Error)$|^(?:Big)?(?:Int|Uint|Float)(?:8|16|32|64)(?:Clamped)?Array$/;

/** Whether `name`, unresolved in the program, is a global a browser or an engine defines. */
export function isHostGlobal(name: string): boolean {
  return NAMES.has(name) || FAMILIES.test(name);
}
