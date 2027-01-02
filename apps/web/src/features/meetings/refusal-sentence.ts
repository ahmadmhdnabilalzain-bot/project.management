import { PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { useLanguage } from '../../i18n/use-language';

/**
 * Why a refusal that names an item was given, in the reader's language. The server writes its
 * sentence in English, and it says more: English readers get it, Arabic readers get ours with the
 * number of the item.
 */
export function useRefusalSentence(error: unknown): string | undefined {
  const { t } = useTranslation('meetings');
  const language = useLanguage();
  if (!(error instanceof ApiError)) return undefined;
  const key =
    error.code === PROBLEM_CODES.actionOwnerInvalid
      ? 'minutes.refusals.actionOwner'
      : error.code === PROBLEM_CODES.minutesInvalid
        ? 'minutes.refusals.invalid'
        : undefined;
  if (key === undefined) return undefined;
  const detail = error.problem?.detail;
  if (language === 'en' && detail !== undefined) return detail;
  const number = /^Item (\d+):/.exec(detail ?? '')?.[1];
  const sentence = t(key);
  return number === undefined ? sentence : `${t('minutes.itemNumber', { number })}: ${sentence}`;
}
