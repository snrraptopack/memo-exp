export interface StorageShim<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

export type StorageFactory = <T>() => StorageShim<T>;

const GLOBAL_STORAGE_KEY = '__AUWLA_ASYNC_STORAGE_V2__';

interface StorageRegistry {
  factory: StorageFactory;
  factoryKey?: symbol;
  version: number;
  readonly storages: Map<string, StorageShim<unknown>>;
}

function getStorageRegistry(): StorageRegistry {
  const globalRecord = globalThis as unknown as Record<string, unknown>;
  const existing = globalRecord[GLOBAL_STORAGE_KEY];
  if (existing !== undefined) return existing as StorageRegistry;
  const registry: StorageRegistry = {
    factory: createSynchronousStorage,
    version: 0,
    storages: new Map(),
  };
  globalRecord[GLOBAL_STORAGE_KEY] = registry;
  return registry;
}

/** Configure the host-specific scoped-storage implementation. */
export function setStorageFactory(factory: StorageFactory, key?: symbol): void {
  const registry = getStorageRegistry();
  // The server entry can be evaluated by both a module runner and native ESM.
  // Reinstalling the same host must not replace stores under active requests.
  if (key !== undefined && registry.factoryKey === key) return;
  registry.factory = factory;
  registry.factoryKey = key;
  registry.version++;
}

function createSynchronousStorage<T>(): StorageShim<T> {
  let currentStore: T | undefined;
  return {
    getStore() {
      return currentStore;
    },
    run<R>(store: T, callback: () => R): R {
      const previous = currentStore;
      currentStore = store;
      try {
        return callback();
      } finally {
        currentStore = previous;
      }
    },
  };
}

export function createStorage<T>(name = 'default'): StorageShim<T> {
  const registry = getStorageRegistry();

  const existing = registry.storages.get(name);
  if (existing !== undefined) {
    return existing as StorageShim<T>;
  }

  // Resolution is lazy so the explicit server entry can install
  // AsyncLocalStorage after the shared kernel module has initialized.
  let resolved: StorageShim<T> | undefined;
  let resolvedVersion = -1;
  const resolve = (): StorageShim<T> => {
    if (resolved === undefined || resolvedVersion !== registry.version) {
      resolved = registry.factory<T>();
      resolvedVersion = registry.version;
    }
    return resolved;
  };
  // A page keeps the synchronous storage for good, and every tracked read asks for its
  // application here. So that storage is this variable, without the calls to reach another.
  let current: T | undefined;
  const storage: StorageShim<T> = {
    getStore() {
      return registry.factory === createSynchronousStorage ? current : resolve().getStore();
    },
    run<R>(store: T, callback: () => R): R {
      if (registry.factory !== createSynchronousStorage) return resolve().run(store, callback);
      const previous = current;
      current = store;
      try {
        return callback();
      } finally {
        current = previous;
      }
    },
  };

  registry.storages.set(name, storage as StorageShim<unknown>);
  return storage;
}
