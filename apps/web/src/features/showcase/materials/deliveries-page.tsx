import {
  type BadgeTone,
  Figures,
  LinkedRecords,
  RecordLink,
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
  const { t, viewer, nameOf, date, format, materials, nameIn, pick, unit, place } = records;
  const quantity = (value: number | null, of: string) =>
    value === null ? '–' : `${format.number(value)} ${unit(of)}`;
  const nameOfMaterial = (id: string) => {
    const material = materials.find((m) => m.id === id);
    return material ? nameIn(material) : '';
  };
  // Due date and inspection come first, so that a tablet shows them without scrolling.
  const columns: RegisterColumn<Delivery>[] = [
    {
      key: 'material',
      header: t('field.material'),
      cell: (d) => (
        <div className="flex min-w-40 flex-col gap-0.5">
          <MaterialName id={d.material} records={records} />
          <bdi className="text-xs text-text-muted">{nameOf(d.supplier_company)}</bdi>
          {d.delivery_note_no !== null && (
            <bdi dir="ltr" className="text-xs text-text-muted">
              {d.delivery_note_no}
            </bdi>
          )}
        </div>
      ),
      sortBy: (d) => nameOfMaterial(d.material),
    },
    {
      key: 'due',
      header: t('field.due'),
      cell: (d) => <span className="whitespace-nowrap">{date(d.due_date)}</span>,
      sortBy: (d) => d.due_date,
    },
    {
      key: 'inspection',
      header: t('field.inspection'),
      cell: (d) => (
        <div className="flex flex-col items-start gap-1">
          <StatusPill tone={STATE_TONE[deliveryState(d)]}>
            {t(`inspection.${deliveryState(d)}`)}
          </StatusPill>
          {d.inspection_record !== null && (
            <span className="text-xs">
              <RecordLink to={`quality-safety/material-inspections/${d.inspection_record}`}>
                <bdi dir="ltr">{d.inspection_no}</bdi>
              </RecordLink>
            </span>
          )}
          {d.remark !== null && (
            <bdi className="min-w-36 max-w-56 text-xs">
              {pick(d.remark, d.remark_ar ?? d.remark)}
            </bdi>
          )}
        </div>
      ),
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
      cell: (d) => (
        <div className="whitespace-nowrap">
          <bdi>{quantity(d.delivered_qty, d.unit)}</bdi>
          {d.refused_qty > 0 && (
            <p className="text-xs text-text-muted">
              {t('field.refused')}: <bdi>{quantity(d.refused_qty, d.unit)}</bdi>
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'place',
      header: t('field.place'),
      cell: (d) => <bdi>{d.storage_place === null ? '–' : place(d.storage_place)}</bdi>,
    },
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
      <LinkedRecords refId="materials/deliveries" />
    </div>
  );
}
