import { useEffect, useRef } from 'react';
import { useDocumentTitle } from '../../shell/use-document-title';

/**
 * For a screen that replaces what was there: names the tab after it and, when its heading takes
 * the returned ref (with `tabIndex={-1}`), moves the focus there so it is read out.
 */
export function usePageHeading(title: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  useDocumentTitle(title);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return heading;
}
