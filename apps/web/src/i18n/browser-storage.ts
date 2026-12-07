import { logger } from '../observability/logger';
import type { PreferenceStorage } from './language-preference';

/**
 * `window.localStorage`, or an in-memory stand-in when the browser blocks it
 * (the getter itself throws in some privacy modes). The stand-in keeps the
 * language switch working for this page view; the loss of persistence is logged.
 */
export function browserPreferenceStorage(
  win: Pick<Window, 'localStorage'> = window,
): PreferenceStorage {
  try {
    return win.localStorage;
  } catch (error) {
    logger.warn('Browser storage is blocked; preferences will not persist.', {
      operation: 'browserPreferenceStorage',
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    const memory = new Map<string, string>();
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => {
        memory.set(key, value);
      },
    };
  }
}
