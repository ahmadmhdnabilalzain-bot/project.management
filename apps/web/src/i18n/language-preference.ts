import { describeError, logger } from '../observability/logger';
import { DEFAULT_LANGUAGE, isLanguage, type Language } from './resources';

/**
 * Persists the chosen language in the browser until a profile API exists
 * (then it becomes a user setting). Language is not sensitive, so localStorage
 * is fine here; tokens must never use it.
 */
export const LANGUAGE_STORAGE_KEY = 'pm.language';

export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Stored choice, else the browser language if it is Arabic, else the product default. */
export function resolveInitialLanguage(
  storage: PreferenceStorage,
  browserLanguages: readonly string[],
): Language {
  const stored = readStored(storage);
  if (stored) return stored;
  const preferred = browserLanguages.find((tag) => tag.toLowerCase().startsWith('ar'));
  return preferred ? 'ar' : DEFAULT_LANGUAGE;
}

export function persistLanguage(storage: PreferenceStorage, language: Language): void {
  try {
    storage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch (error) {
    // Storage can be blocked (private mode, policy). The switch still applies for this
    // session; only persistence is lost, so say so instead of failing silently.
    logger.warn('Could not persist the language preference.', describeError(error));
  }
}

function readStored(storage: PreferenceStorage): Language | undefined {
  try {
    const value = storage.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(value) ? value : undefined;
  } catch {
    // Reading is best-effort: an unreadable store is the same as "no preference yet".
    return undefined;
  }
}
