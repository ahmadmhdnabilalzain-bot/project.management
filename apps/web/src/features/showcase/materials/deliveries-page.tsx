import {
  type BadgeTone,
  Figures,
  Register,
  type RegisterColumn,
  ShowcaseHeader,
  StatusPill,
} from '../ui';
import type { Delivery } from './model';
import { MaterialName } from './parts';
import { deliveryState, priceFor, seesRecordsOf } from './rules';
import { type Records, useMaterials } from './use-materials';

const STATE_TONE: Record<ReturnType<typeof deliveryState>, BadgeTone> = {
  accepted: 'success',
  accepted_with_remarks: 'info',
  refused_partial: 'warning',
  refused: 'danger',
  pending: 'warning',
  expected: 'neutral',
  late: 'danger',
};

export function DeliveryRegister({
  rows,
  records,
}: {
  readonly rows: readonly Delivery[];
  readonly records: Records;
}) {
  const { t, viewer, nameOf, date, format, materials, nameIn } = records;
  const quantity = (value: number | null, unit: string) =>
    value === null ? '–' : `${format.number(value)} ${unit}`;
  const nameOfMaterial = (id: string) => {
    const material = materials.find((m) => m.id === id);
    return material ? nameIn(material) : '';
  };
  const columns: RegisterColumn<Delivery>[] = [
    {
      key: 'material',
      header: t('field.material'),
      cell: (d) => (
        <div className="min-w-48">
          <MaterialName id={d.material} records={records} />
        </div>
      ),
      sortBy: (d) => nameOfMaterial(d.material),
    },
    {
      key: 'note',
      header: t('field.noteNo'),
      cell: (d) => <bdi className="whitespace-nowrap">{d.delivery_note_no ?? '–'}</bdi>,
    },
    {
      key: 'supplier',
      header: t('field.supplier'),
      cell: (d) => <bdi className="block min-w-40">{nameOf(d.supplier_company)}</bdi>,
    },
    {
      key: 'due',
      header: t('field.due'),
      cell: (d) => <span className="whitespace-nowrap">{date(d.due_date)}</span>,
      sortBy: (d) => d.due_date,
    },
    {
      key: 'ordered',
      header: t('field.ordered'),
      align: 'end',
      cell: (d) => <bdi className="whitespace-nowrap">{quantity(d.ordered_qty, d.unit)}</bdi>,
    },
    {
      key: 'delivered',
      header: t('field.delivered'),
      align: 'end',
      cell: (d) => <bdi className="whitespace-nowrap">{quantity(d.delivered_qty, d.unit)}</bdi>,
    },
    {
      key: 'refused',
      header: t('field.refused'),
      align: 'end',
      cell: (d) =>
        d.refused_qty > 0 ? (
          <bdi className="whitespace-nowrap">{quantity(d.refused_qty, d.unit)}</bdi>
        ) : (
          '–'
        ),
    },
    {
      key: 'inspection',
      header: t('field.inspection'),
      cell: (d) => (
        <div className="flex flex-col items-start gap-1">
          <StatusPill tone={STATE_TONE[deliveryState(d)]}>
            {t(`inspection.${deliveryState(d)}`)}
          </StatusPill>
          {d.inspection_no !== null && (
            <bdi className="text-xs text-text-muted">{d.inspection_no}</bdi>
          )}
          {d.remark !== null && <bdi className="min-w-40 text-xs">{d.remark}</bdi>}
        </div>
      ),
    },
    { key: 'place', header: t('field.place'), cell: (d) => <bdi>{d.storage_place ?? '–'}</bdi> },
  ];
  // The column is there only for a company that bought something in this list.
  if (viewer && rows.some((row) => priceFor(row, viewer) !== undefined)) {
    columns.push({
      key: 'price',
      header: t('field.price'),
      align: 'end',
      cell: (d) => {
        const price = priceFor(d, viewer);
        return price === undefined ? '–' : format.number(price);
      },
    });
  }
  return (
    <Register
      caption={t('pages.deliveries')}
      rows={rows}
      getRowId={(d) => d.id}
      columns={columns}
      searchText={(d) =>
        `${nameOfMaterial(d.material)} ${d.delivery_note_no ?? ''} ${nameOf(d.supplier_company)}`
      }
      filters={[
        {
          key: 'state',
          label: t('field.inspection'),
          options: (Object.keys(STATE_TONE) as (keyof typeof STATE_TONE)[]).map((value) => ({
            value,
            label: t(`inspection.${value}`),
          })),
          valueOf: deliveryState,
        },
      ]}
    />
  );
}

export function DeliveriesPage() {
  const records = useMaterials();
  const { t, viewer, deliveries, format } = records;
  if (!viewer) return null;
  // The newest first: what is coming at the top, then what arrived last.
  const rows = deliveries
    .filter((d) => seesRecordsOf(d.buyer_company, viewer))
    .toSorted((a, b) => b.due_day - a.due_day);
  const count = (matches: (d: Delivery) => boolean) => format.number(rows.filter(matches).length);
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('pages.deliveries')} />
      <Figures
        tiles={[
          {
            label: t('figures.expected'),
            value: count((d) => deliveryState(d) === 'expected' && d.due_day <= 14),
          },
          { label: t('figures.late'), value: count((d) => deliveryState(d) === 'late') },
          { label: t('figures.waiting'), value: count((d) => deliveryState(d) === 'pending') },
          { label: t('figures.refused'), value: count((d) => d.refused_qty > 0) },
        ]}
      />
      <DeliveryRegister rows={rows} records={records} />
    </div>
  );
}
