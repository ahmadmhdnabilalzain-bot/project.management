import type { Store } from './ports';

export const OWNER_KEY = 'owner';
/** The account of whoever is signed in now. It is removed before a sign-in, never by `claim`. */
export const ACCOUNT_KEY = 'cache:me';
/** What one person's company was shown. Unsent work is not here: it is kept by its writer. */
const SHOWN = ['cache:', 'drawing:', 'sheet:'] as const;

/**
 * Called before anything kept is shown. A phone passes hands, and a sign-in can end without
 * anybody signing out: when the writer differs, what the earlier one was shown is removed.
 */
export async function claim(store: Store, writer: string): Promise<void> {
  if ((await store.read(OWNER_KEY)) === writer) return;
  for (const prefix of SHOWN) {
    for (const key of await store.keys(prefix)) {
      if (key !== ACCOUNT_KEY) await store.remove(key);
    }
  }
  await store.write(OWNER_KEY, writer);
}
