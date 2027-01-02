import type { Store } from './ports.js';

/**
 * A part of a store that only sees its own keys. The sign-in of one installation must never be
 * read, and so never sent, for another. The separator is one the keystore accepts.
 */
export function namespaced(store: Store, namespace: string): Store {
  const full = (key: string) => `${namespace}.${key}`;
  return {
    read: (key) => store.read(full(key)),
    write: (key, value) => store.write(full(key), value),
    remove: (key) => store.remove(full(key)),
    keys: async (prefix) =>
      (await store.keys(full(prefix))).map((key) => key.slice(namespace.length + 1)),
    clear: async () => {
      for (const key of await store.keys(full(''))) await store.remove(key);
    },
  };
}
