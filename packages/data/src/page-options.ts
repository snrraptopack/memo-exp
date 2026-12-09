/** Shared page response validation & decoding setup used by both client and server page sources. */
import { acceptPageContent, decodePageHtml, decodePageFrames, getActiveEnvironment, isPageContent, type PageContent } from '@auwla/runtime';
import { registerCompilerTransferContract } from './request-transfer';
import { registerResponseDecoder, registerResponseStreamDecoder } from './response-decoder';
import type { FetchOptions, StandardSchemaV1 } from './types';

export type PageBindingLoader = (id: string, key: string | undefined) => Promise<void> | void;

const validators = new WeakMap<PageBindingLoader, StandardSchemaV1<unknown, PageContent>>();

export function pageSourceOptions(options: FetchOptions, loader: PageBindingLoader): FetchOptions {
  let validate = validators.get(loader);
  if (!validate) {
    validate = {
      '~standard': {
        version: 1,
        vendor: 'auwla:page',
        validate(input) {
          if (!isPageContent(input)) {
            return { issues: [{ message: 'Invalid server page response' }] };
          }
          // The host validates identities on both sides; only the browser imports bindings.
          const loaded = loader(input.id, getActiveEnvironment().mode.startsWith('server-') ? undefined : input.binding?.key);
          return loaded ? loaded.then(() => ({ value: acceptPageContent(input) })) : { value: acceptPageContent(input) };
        },
      },
    };
    validators.set(loader, validate);
    registerCompilerTransferContract(validate, 'aw-fetch/v1:page:1');
    registerResponseDecoder(validate, async (response) => {
      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (mediaType !== 'text/html' || response.headers.get('x-aw-page') !== '1') {
        throw new TypeError('auwla: expected a versioned server page HTML response');
      }
      return decodePageHtml(await response.text());
    });
    registerResponseStreamDecoder(validate, (response, signal) => {
      if (response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'text/html' || response.body === null) {
        throw new TypeError('auwla: expected server page HTML delivery');
      }
      return decodePageFrames(response.body, signal);
    });
  }
  const validated = { ...options, validate };
  return validated;
}
