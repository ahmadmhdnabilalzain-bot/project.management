/** What the drawings say of an item's quantity, beside the quantity the bill holds. */
import type { BoqItem, BoqMeasuredItem } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Button, type DataTableColumn } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { MEASURE_PATH } from './paths';

export interface MeasuredColumn {
  readonly projectId: string;
  readonly byItem: ReadonlyMap<string, BoqMeasuredItem>;
  readonly isCarrying: boolean;
  /** Left out when the quantity cannot be changed. */
  readonly onUse: ((item: BoqItem) => void) | undefined;
}

export const measuredColumn = (
  measured: MeasuredColumn,
  header: string,
): DataTableColumn<BoqItem> => ({
  key: 'measured',
  header,
  cell: (item) => <Measured item={item} measured={measured} />,
});

function Measured({
  item,
  measured,
}: {
  readonly item: BoqItem;
  readonly measured: MeasuredColumn;
}) {
  const { t } = useTranslation('boq');
  const { locale } = useFormatters();
  const found = measured.byItem.get(item.id);
  if (!found) return null;
  const figure = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  const differs = found.total !== null && Number(found.total) !== Number(item.quantity);

  return (
    <span className="flex flex-col items-start gap-1">
      {found.total === null ? (
        <span className="text-critical">{t('measure.misfit')}</span>
      ) : (
        <span className="numbers">{figure.format(Number(found.total))}</span>
      )}
      <span className="text-sm text-text-muted">
        {t('measure.count', { count: found.measurements })}
      </span>
      {found.sources.map((source) => (
        <span key={source.revisionId} className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            to={MEASURE_PATH}
            params={{
              projectId: measured.projectId,
              drawingId: source.drawingId,
              revisionId: source.revisionId,
            }}
            className="inline-flex min-h-6 items-center text-accent-text underline max-md:min-h-11"
          >
            <bdi dir="ltr">
              {t('measure.source', { number: source.number, code: source.revisionCode })}
            </bdi>
          </Link>
          {source.isSuperseded && <Badge tone="warning">{t('measure.old')}</Badge>}
        </span>
      ))}
      {measured.onUse && differs && (
        <Button
          variant="secondary"
          size="sm"
          isLoading={measured.isCarrying}
          aria-label={t('measure.useNamed', { item: item.itemNo })}
          onClick={() => {
            measured.onUse?.(item);
          }}
        >
          {t('measure.use')}
        </Button>
      )}
    </span>
  );
}
