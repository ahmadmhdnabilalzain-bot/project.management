import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { usePaperWords } from './words';

export function ShowMore({
  list,
}: {
  readonly list: {
    readonly hasNextPage: boolean;
    readonly isFetchingNextPage: boolean;
    readonly fetchNextPage: () => unknown;
  };
}) {
  const { t } = useTranslation('company-papers');
  if (!list.hasNextPage) return null;
  return (
    <Button
      variant="secondary"
      disabled={list.isFetchingNextPage}
      onClick={() => void list.fetchNextPage()}
    >
      {t('more')}
    </Button>
  );
}

export const Stack = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex flex-col gap-4">{children}</div>
);

/** Shown when the types, jobs or companies could not be read: their names would be blank. */
export function NamesError() {
  const { t } = useTranslation('company-papers');
  const { failure, retry } = usePaperWords();
  if (failure === null) return null;
  return <ErrorState title={t('loadFailed')} error={failure} onRetry={retry} />;
}

/**
 * Where focus goes when the control that was pressed is gone, as the button of a renewed or
 * removed paper is: to the region of `ref`, and not to the top of the page. `isOpen` is true while
 * a dialog or a call is under way; `attempt` changes with each call, so that one answered before
 * the page drew it as under way is still seen.
 */
export function useFocusWhenOpenerGone(isOpen: boolean, attempt = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef({ isOpen: false, attempt });
  // Runs after the dialog's own effect has tried to give focus back.
  useEffect(() => {
    const ended = last.current.isOpen || last.current.attempt !== attempt;
    if (!isOpen && ended && document.activeElement === document.body) {
      ref.current?.focus();
    }
    last.current = { isOpen, attempt };
  }, [isOpen, attempt]);
  return ref;
}
