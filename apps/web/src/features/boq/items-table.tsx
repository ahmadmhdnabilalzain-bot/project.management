import { BOQ_CURRENCY, type BoqItem, type BoqItemPrice, type BoqPriceList } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, DataTable, type DataTableColumn } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { formatAmount } from '../contracts/money';
import { measuredColumn, type MeasuredColumn } from './measure/measured-column';

export interface ItemsTableProps {
  readonly caption: string;
  readonly items: readonly BoqItem[];
  /** By item id. `undefined` when the caller may not read prices: no price column is drawn. */
  readonly prices: ReadonlyMap<string, BoqItemPrice> | undefined;
  /** What the prices are, and whether the prices as sent stand beside them. */
  readonly priced: Pick<BoqPriceList, 'basis' | 'agreedTotalMinor'> | undefined;
  readonly onEdit: ((item: BoqItem) => void) | undefined;
  readonly onPrice: ((item: BoqItem) => void) | undefined;
  /** The owner's view of what a measured rate is built from. */
  readonly onBuildUp?: ((item: BoqItem) => void) | undefined;
  /** What the caller's company measured, by item id; `undefined` when nothing of the bill is. */
  readonly measured?: MeasuredColumn | undefined;
}

export function ItemsTable(props: ItemsTableProps) {
  const { caption, items, prices, priced, onEdit, onPrice, onBuildUp, measured } = props;
  const { t, i18n } = useTranslation('boq');
  const { locale } = useFormatters();
  const isArabic = i18n.language.startsWith('ar');

  const description = (item: BoqItem) => {
    const text = isArabic
      ? item.descriptionAr || item.descriptionEn
      : item.descriptionEn || item.descriptionAr;
    return (
      <span dir="auto" className="whitespace-pre-line">
        {text}
      </span>
    );
  };
  const money = (minor: number | null | undefined) =>
    minor === null || minor === undefined ? (
      <span className="text-text-muted">{t('price.none')}</span>
    ) : (
      <span className="numbers">{formatAmount(minor, BOQ_CURRENCY, locale)}</span>
    );

  const columns: DataTableColumn<BoqItem>[] = [
    { key: 'no', header: t('item.no'), cell: (item) => <bdi>{item.itemNo}</bdi> },
    { key: 'description', header: t('item.description'), cell: description },
    { key: 'unit', header: t('item.unit'), cell: (item) => <bdi>{item.unit}</bdi> },
    {
      key: 'quantity',
      header: t('item.quantity'),
      align: 'end',
      cell: (item) => <span className="numbers">{item.quantity}</span>,
    },
  ];
  if (measured) columns.push(measuredColumn(measured, t('measure.column')));
  if (prices) {
    const isAsSent = priced?.basis === 'agreed';
    columns.push(
      {
        key: 'rate',
        header: t(isAsSent ? 'price.sentColumn' : 'price.column'),
        align: 'end',
        cell: (item) => (
          <>
            {money(prices.get(item.id)?.rateMinor ?? prices.get(item.id)?.lumpSumMinor)}
            {prices.get(item.id)?.fromBuildUp && (
              <span className="block text-xs text-text-muted">{t('rates.mark')}</span>
            )}
          </>
        ),
      },
      {
        key: 'amount',
        header: t(isAsSent ? 'price.sentAmount' : 'price.amount'),
        align: 'end',
        cell: (item) => money(prices.get(item.id)?.amountMinor),
      },
    );
    if (priced?.basis === 'working' && priced.agreedTotalMinor !== null) {
      const sent = (item: BoqItem) => prices.get(item.id)?.agreed;
      columns.push(
        {
          key: 'sentRate',
          header: t('price.sentColumn'),
          align: 'end',
          cell: (item) => money(sent(item)?.rateMinor ?? sent(item)?.lumpSumMinor),
        },
        {
          key: 'sentAmount',
          header: t('price.sentAmount'),
          align: 'end',
          cell: (item) => money(sent(item)?.amountMinor),
        },
      );
    }
  }
  if (onEdit || onPrice || onBuildUp) {
    columns.push({
      key: 'actions',
      header: t('item.actions'),
      cell: (item) => (
        <span className="flex flex-wrap gap-2">
          {onEdit && (
            <Button
              variant="secondary"
              aria-label={t('item.editNamed', { item: item.itemNo })}
              onClick={() => {
                onEdit(item);
              }}
            >
              {t('item.editShort')}
            </Button>
          )}
          {onPrice && (
            <Button
              variant="secondary"
              aria-label={t('price.title', { item: item.itemNo })}
              onClick={() => {
                onPrice(item);
              }}
            >
              {t('price.short')}
            </Button>
          )}
          {onBuildUp && item.kind === 'measured' && (
            <Button
              variant="secondary"
              aria-label={t('rates.title', { item: item.itemNo })}
              onClick={() => {
                onBuildUp(item);
              }}
            >
              {t('rates.short')}
            </Button>
          )}
        </span>
      ),
    });
  }

  return (
    <DataTable caption={caption} columns={columns} rows={items} getRowId={(item) => item.id} />
  );
}
