/**
 * Optional capability adapters for resource kinds (`$forms`, `$read`, module-scope
 * sources, and live optimistic protection).
 *
 * Each feature registers its adapter on first creation so `resource.ts` and
 * `transparent.ts` never statically import features an application does not use.
 */
import type { LiveStamp } from './live-stamps';
import type { FetchResource, ResourceListener, ResourceSnapshot } from './types';

export interface FormAdapter {
  isFormSource(value: unknown): boolean;
  formSourceSnapshot(form: unknown): ResourceSnapshot<unknown>;
  subscribeFormSource(form: unknown, listener: ResourceListener<unknown>): () => void;
  formSourceOperationId(form: unknown): string;
  formSourceVersion(form: unknown): number;
  disposeFormSource(form: unknown): void;
  notifyFormSource(form: unknown): void;
}

export interface ReadAdapter {
  isReadResource(value: unknown): boolean;
  readResourceIsLive(resource: FetchResource<unknown>): boolean;
  subscribeReadResource<T>(resource: FetchResource<T>, listener: ResourceListener<T>): () => void;
  disposeReadResource<T>(resource: FetchResource<T>): void;
  adoptReadResource<T>(resource: FetchResource<T>, candidate: FetchResource<T>): void;
  readResourceSnapshot<T>(resource: FetchResource<T>): ResourceSnapshot<T>;
  tryReadResourcePayloadSnapshot(value: object): ResourceSnapshot<unknown> | undefined;
  readResourceOperationId<T>(resource: FetchResource<T>): string;
  readResourceWritten(resource: FetchResource<unknown>): object;
}

export interface ModuleSourceAdapter {
  isModuleSourceRef(value: unknown): boolean;
  resolveModuleSource<T>(ref: unknown): T;
}

export interface LiveProtectionLike {
  readonly stamp: LiveStamp | undefined;
  receive(value: unknown, stamp: LiveStamp): void;
  protect(): (updates?: readonly LiveStamp[]) => void;
  clear(): void;
}

export interface LiveAdapter {
  createProtection(
    apply: (value: unknown) => void,
    url: string,
    method: string,
    sourceId: string,
  ): LiveProtectionLike;
  createDiagnosticId(): string | undefined;
}

export let formAdapter: FormAdapter | null = null;
export let readAdapter: ReadAdapter | null = null;
export let moduleSourceAdapter: ModuleSourceAdapter | null = null;
export let liveAdapter: LiveAdapter | null = null;

export function registerFormAdapter(adapter: FormAdapter): void {
  formAdapter = adapter;
}

export function registerReadAdapter(adapter: ReadAdapter): void {
  readAdapter = adapter;
}

export function registerModuleSourceAdapter(adapter: ModuleSourceAdapter): void {
  moduleSourceAdapter = adapter;
}

export function registerLiveAdapter(adapter: LiveAdapter): void {
  liveAdapter = adapter;
}
