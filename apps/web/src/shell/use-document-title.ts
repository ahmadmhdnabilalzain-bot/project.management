import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

/** Sets `<title>` to "Page — App name" (WCAG 2.4.2) and keeps it in step with the language. */
export function useDocumentTitle(page: string): void {
  const { t } = useTranslation('common');
  const appName = t('appName');
  useEffect(() => {
    document.title = `${page} — ${appName}`;
  }, [page, appName]);
}
