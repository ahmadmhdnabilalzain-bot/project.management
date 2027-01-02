import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';

/** Rows drawn at once: enough for most sites, and a large programme stays usable. */
const PAGE = 300;

/** Draws the first page of `items`, and one page more each time it is asked. */
export function Paged<Item>({
  items,
  children,
}: {
  readonly items: readonly Item[];
  readonly children: (visible: readonly Item[]) => ReactNode;
}) {
  const { t } = useTranslation('programme');
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      {children(items.slice(0, shown))}
      {items.length > shown && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-text-muted">
            {t('summary.showing', { shown, count: items.length })}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setShown(shown + PAGE);
            }}
          >
            {t('summary.more')}
          </Button>
        </div>
      )}
    </>
  );
}
