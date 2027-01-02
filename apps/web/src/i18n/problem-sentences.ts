import type { i18n as I18n } from 'i18next';
import { describeError, logger } from '../observability/logger';

export type LoadSentences = () => Promise<object>;

const loadFile: LoadSentences = async () => (await import('../locales/en/errors.json')).default;

/** Keys that name a sentence of `errors.json`. */
const SENTENCE = /^(code|copy|importIssue)\./;

/**
 * Fetches the English sentence for each problem code, right after the start and outside the first
 * load: they grow with every module, and nobody needs them before something is refused. Screens
 * that already show a refusal are drawn again. If they do not arrive, `wordsForMissing` speaks.
 */
export async function loadProblemSentences(
  i18n: I18n,
  load: LoadSentences = loadFile,
): Promise<void> {
  try {
    i18n.addResourceBundle('en', 'errors', await load(), true);
    i18n.emit('loaded', { en: ['errors'] });
  } catch (error) {
    logger.warn('The sentences for refusals could not be loaded.', describeError(error));
  }
}

/** What stands in for a string that is not there: never the bare code of a refusal. */
export function wordsForMissing(i18n: I18n, key: string): string {
  return SENTENCE.test(key) ? i18n.t('unexplained', { ns: 'errors' }) : key;
}
