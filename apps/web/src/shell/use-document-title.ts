import { useEffect } from 'react';
import { documentTitle } from '../brand';
import { useLanguage } from '../i18n/use-language';

/** Sets `<title>` to "Page · MubinFlow" (WCAG 2.4.2) and keeps it in step with the language. */
export function useDocumentTitle(page: string): void {
  const language = useLanguage();
  useEffect(() => {
    document.title = documentTitle(language, page);
  }, [page, language]);
}
