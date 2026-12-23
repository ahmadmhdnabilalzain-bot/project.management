import { Figures, Register, ShowcaseHeader, StatusPill } from '../ui';
import type { StockLine } from './model';
import { MaterialName } from './parts';
import { COVER_WARNING_DAYS, daysOfCover, receivedOf, seesRecordsOf } from './rules';
import { useMaterials } from './use-materials';

const runsOut = (line: StockLine) => {
  const days = daysOfCover(line);
  return days !== undefined && days <= COVER_WARNING_DAYS;
};
const isBelow = (line: StockLine) => line.on_hand < line.minimum;
const stateOf = (line: StockLine) => (runsOut(line) ? 'soon' : isBelow(line) ? 'below' : 'ok');

export function StockPage() {
  const records = useMaterials();
  const { t, viewer, stock, deliveries, materials, nameOf, nameIn, format, unit, place } = records;
  if (!viewer) return null;
  const rows = stock
    .filter((line) => seesRecordsOf(line.holder_company, viewer))
    .toSorted((a, b) => (daysOfCover(a) ?? Infinity) - (daysOfCover(b) ?? Infinity));
  const nameOfMaterial = (id: string) => {
    const material = materials.find((m) => m.id === id);
    return material ? nameIn(material) : '';
  };
  const amount = (value: number, of: string) => (
    <bdi className="whitespace-nowrap">{`${format.number(value)} ${unit(of)}`}</bdi>
  );
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('pages.stock')} />
      <Figures
        tiles={[
          { label: t('stock.soon'), value: format.number(rows.filter(runsOut).length) },
          { label: t('stock.below'), value: format.number(rows.filter(isBelow).length) },
          { label: t('figures.lines'), value: format.number(rows.length) },
        ]}
      />
      <Register
        caption={t('pages.stock')}
        rows={rows}
        getRowId={(s) => s.id}
        searchText={(s) => `${nameOfMaterial(s.material)} ${s.storage_place}`}
        filters={[
          {
            key: 'state',
            label: t('field.status'),
            options: (['soon', 'below', 'ok'] as const).map((value) => ({
              value,
              label: t(`stock.${value}`),
            })),
            valueOf: stateOf,
          },
        ]}
        columns={[
          {
            key: 'material',
            header: t('field.material'),
            cell: (s) => (
              <div className="min-w-48">
                <MaterialName id={s.material} records={records} />
              </div>
            ),
            sortBy: (s) => nameOfMaterial(s.material),
          },
          // The state and the days of cover first: a tablet shows them without scrolling.
          {
            key: 'state',
            header: t('field.status'),
            cell: (s) => (
              <div className="flex flex-col items-start gap-1">
                {runsOut(s) && <StatusPill tone="danger">{t('stock.soon')}</StatusPill>}
                {isBelow(s) && <StatusPill tone="warning">{t('stock.below')}</StatusPill>}
                {stateOf(s) === 'ok' && <StatusPill tone="success">{t('stock.ok')}</StatusPill>}
              </div>
            ),
          },
          {
            key: 'cover',
            header: t('field.cover'),
            cell: (s) => {
              const days = daysOfCover(s);
              return days === undefined ? t('stock.noUse') : t('stock.days', { count: days });
            },
            sortBy: (s) => daysOfCover(s) ?? Number.MAX_SAFE_INTEGER,
          },
          {
            key: 'on',
            header: t('field.onHand'),
            align: 'end',
            cell: (s) => amount(s.on_hand, s.unit),
          },
          {
            key: 'min',
            header: t('field.minimum'),
            align: 'end',
            cell: (s) => amount(s.minimum, s.unit),
          },
          {
            key: 'received',
            header: t('field.received'),
            align: 'end',
            cell: (s) => amount(receivedOf(s.material, deliveries), s.unit),
          },
          {
            key: 'issued',
            header: t('field.issued'),
            align: 'end',
            cell: (s) => amount(receivedOf(s.material, deliveries) - s.on_hand, s.unit),
          },
          {
            key: 'place',
            header: t('field.place'),
            cell: (s) => (
              <div className="flex flex-col gap-0.5">
                <bdi>{place(s.storage_place)}</bdi>
                <bdi className="text-xs text-text-muted">{nameOf(s.holder_company)}</bdi>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
