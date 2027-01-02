import { z } from 'zod';
import { ApiError } from './api';
import { type Clock, DAY_MS, readJson, type Store } from './ports';
import { OfflineError } from './session';

/** A list older than this is not shown: too much may have changed. */
const KEEP_MS = 7 * DAY_MS;

export interface Read<T> {
  readonly value: T;
  /** When it came from the server. */
  readonly at: number;
  /** True when the server could not be reached and this is the copy kept. */
  readonly stale: boolean;
}

const entrySchema = z.object({ at: z.number(), value: z.unknown() });

/** No signal, or a server too busy or unwell to answer: the copy still stands. */
const noAnswer = (error: unknown): boolean =>
  error instanceof OfflineError ||
  (error instanceof ApiError && (error.status === 429 || error.status >= 500));

/**
 * Asks the server, and falls back to the last copy only when there is no answer. A refusal is never
 * hidden behind a copy: it removes it.
 */
export async function readThrough<T>(
  deps: { store: Store; now: Clock },
  key: string,
  parse: { parse(value: unknown): T },
  ask: () => Promise<T>,
): Promise<Read<T>> {
  const { store, now } = deps;
  const storeKey = `cache:${key}`;
  try {
    const value = await ask();
    const at = now();
    await store.write(storeKey, JSON.stringify({ at, value }));
    return { value, at, stale: false };
  } catch (error) {
    if (!noAnswer(error)) {
      await store.remove(storeKey);
      throw error;
    }
    const kept = await readJson(store, storeKey, (raw) => {
      const entry = entrySchema.parse(raw);
      return { at: entry.at, value: parse.parse(entry.value) };
    });
    if (kept === null || now() - kept.at > KEEP_MS) throw error;
    return { ...kept, stale: true };
  }
}
