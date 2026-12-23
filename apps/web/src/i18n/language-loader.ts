import type { i18n as I18n } from 'i18next';
import { describeError, logger } from '../observability/logger';
import type { Language } from './resources';

export type LoadArabic = () => Promise<object>;

const loadArabicFile: LoadArabic = async () => (await import('./arabic')).arabic;

/**
 * Makes the shell's strings of a language available; English always is. Answers false when they
 * did not arrive, as without a signal: the caller then stays in the language it has.
 */
export async function ensureLanguage(
  i18n: I18n,
  language: Language,
  load: LoadArabic = loadArabicFile,
): Promise<boolean> {
  if (language === 'en' || i18n.hasResourceBundle('ar', 'shell')) return true;
  try {
    for (const [namespace, strings] of Object.entries(await load())) {
      i18n.addResourceBundle('ar', namespace, strings);
    }
    return true;
  } catch (error) {
    logger.warn('The Arabic strings could not be loaded.', describeError(error));
    return false;
  }
}

/** Switches the interface once the strings are there, so nobody sees a half-translated screen. */
export async function switchLanguage(
  i18n: I18n,
  language: Language,
  load?: LoadArabic,
): Promise<void> {
  if (await ensureLanguage(i18n, language, load)) await i18n.changeLanguage(language);
}
