import type { Store } from '../core/ports';

/**
 * For the walk in a browser only, which is never deployed: a browser has no keystore and no
 * encrypted database, and nothing here pretends to be one.
 */
function over(storage: () => Storage, namespace: string): Store {
  const full = (key: string) => `${namespace}:${key}`;
  const own = (prefix: string) =>
    Object.keys(storage())
      .filter((key) => key.startsWith(full(prefix)))
      .map((key) => key.slice(namespace.length + 1));
  return {
    read: (key) => Promise.resolve(storage().getItem(full(key))),
    write: (key, value) => {
      storage().setItem(full(key), value);
      return Promise.resolve();
    },
    remove: (key) => {
      storage().removeItem(full(key));
      return Promise.resolve();
    },
    keys: (prefix) => Promise.resolve(own(prefix).sort()),
    clear: () => {
      for (const key of own('')) storage().removeItem(full(key));
      return Promise.resolve();
    },
  };
}

export function openStore(name: string): Promise<Store> {
  return Promise.resolve(over(() => localStorage, name));
}

export const secrets: Store = over(() => sessionStorage, 'secrets');
