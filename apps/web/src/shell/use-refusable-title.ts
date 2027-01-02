import { useTranslation } from 'react-i18next';
import { isRefusal } from '../api/errors';
import { useDocumentTitle } from './use-document-title';

/**
 * The tab title of a page that shows "not found" when the server refuses it. The page's own hook
 * runs again when the language changes, so it has to know of the refusal too.
 */
export function useRefusableTitle(title: string, ...errors: readonly unknown[]): void {
  const { t } = useTranslation('common');
  useDocumentTitle(errors.some(isRefusal) ? t('notFound.title') : title);
}
