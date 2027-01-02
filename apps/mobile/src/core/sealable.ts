import type { Store } from './ports';
import { SignedOutError } from './session';

/**
 * A store that can be emptied for good. A download or a list still on its way when the person signs
 * out must not put anything back, so `destroy` refuses new writes, waits for those under way and
 * only then clears.
 */
export function sealable(inner: Store): { store: Store; destroy: () => Promise<void> } {
  let sealed = false;
  const underWay = new Set<Promise<void>>();
  const write = (operation: () => Promise<void>): Promise<void> => {
    if (sealed) return Promise.reject(new SignedOutError());
    const running = operation();
    underWay.add(running);
    const done = () => void underWay.delete(running);
    running.then(done, done);
    return running;
  };
  return {
    store: {
      read: (key) => inner.read(key),
      write: (key, value) => write(() => inner.write(key, value)),
      remove: (key) => write(() => inner.remove(key)),
      keys: (prefix) => inner.keys(prefix),
      clear: () => write(() => inner.clear()),
    },
    async destroy() {
      sealed = true;
      await Promise.allSettled(underWay);
      await inner.clear();
    },
  };
}
