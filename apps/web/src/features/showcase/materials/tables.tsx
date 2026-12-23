import { Badge, type BadgeTone, DataTable, type DataTableColumn } from '../../../components/ui';
import { useArea } from './context';
import { Filters, NoMatch, useFiltered } from './gallery';
import type { Delivery, Material, StockLine } from './model';
import { AreaLink, StatusPill } from './parts';
import { COVER_WARNING_DAYS, daysOfCover, priceFor, seesRecordsOf } from './rules';

/** The name of a material as a link to its sample page, when the viewer may open it. */
function useMaterialCell() {
  const { data, viewer, nameIn } = useArea();
  return (id: string) => {
    const material = data.materials.find((m) => m.id === id);
    if (material === undefined) return null;
    const closed =
      viewer.side === 'client' &&
      (material.status === 'in_review' || material.status === 'rejected');
    return closed ? (
      <bdi>{nameIn(material)}</bdi>
    ) : (
      <AreaLink to={{ view: 'samples', item: material.id }}>
        <bdi>{nameIn(material)}</bdi>
      </AreaLink>
    );
  };
}

export function Register() {
  const { t, nameIn, nameOf, dateOf } = useArea();
  const { rows } = useFiltered();
  const columns: readonly DataTableColumn<Material>[] = [
    {
      key: 'ref',
      header: t('field.ref'),
      cell: (m) => <bdi className="whitespace-nowrap">{m.ref}</bdi>,
    },
    {
      key: 'name',
      header: t('field.material'),
      cell: (m) => (
        <AreaLink to={{ view: 'samples', item: m.id }}>
          <bdi className="min-w-48">{nameIn(m)}</bdi>
        </AreaLink>
      ),
    },
    { key: 'maker', header: t('field.maker'), cell: (m) => <bdi>{m.maker}</bdi> },
    {
      key: 'spec',
      header: t('field.spec'),
      cell: (m) => <bdi className="whitespace-nowrap">{m.spec_section}</bdi>,
    },
    { key: 'status', header: t('field.status'), cell: (m) => <StatusPill status={m.status} /> },
    {
      key: 'by',
      header: t('field.responsible'),
      cell: (m) => <bdi>{nameOf(m.responsible_company)}</bdi>,
    },
    {
      key: 'decided',
      header: t('field.decided'),
      cell: (m) =>
        m.decided_day === null ? (
          '–'
        ) : (
          <span className="whitespace-nowrap">{dateOf(m.decided_day)}</span>
        ),
    },
  ];
  return (
    <>
      <Filters />
      {rows.length === 0 ? (
        <NoMatch />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={(m) => m.id}
          caption={t('views.register')}
          isCaptionHidden
          footer={
            <p role="status" className="text-sm text-text-muted">
              {t('count', { count: rows.length })}
            </p>
          }
        />
      )}
    </>
  );
}

const INSPECTION_TONE: Record<string, BadgeTone> = {
  accepted: 'success',
  accepted_with_remarks: 'info',
  refused_partial: 'warning',
  refused: 'danger',
  pending: 'warning',
  expected: 'neutral',
  late: 'danger',
};

export function DeliveryTable({ rows }: { readonly rows: readonly Delivery[] }) {
  const { t, viewer, nameOf, dateOf, format } = useArea();
  const material = useMaterialCell();
  const state = (d: Delivery) => d.inspection ?? (d.due_day < 0 ? 'late' : 'expected');
  const quantity = (value: number | null, unit: string) =>
    value === null ? '–' : `${format.number(value)} ${unit}`;
  const columns: DataTableColumn<Delivery>[] = [
    {
      key: 'material',
      header: t('field.material'),
      cell: (d) => <div className="min-w-48">{material(d.material)}</div>,
    },
    {
      key: 'note',
      header: t('field.noteNo'),
      cell: (d) => <bdi className="whitespace-nowrap">{d.delivery_note_no ?? '–'}</bdi>,
    },
    {
      key: 'supplier',
      header: t('field.supplier'),
      cell: (d) => <bdi>{nameOf(d.supplier_company)}</bdi>,
    },
    {
      key: 'due',
      header: t('field.due'),
      cell: (d) => <span className="whitespace-nowrap">{dateOf(d.due_day)}</span>,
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
          <Badge tone={INSPECTION_TONE[state(d)] ?? 'neutral'}>{t(`inspection.${state(d)}`)}</Badge>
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
  if (rows.some((row) => priceFor(row, viewer) !== undefined)) {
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
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(d) => d.id}
      caption={t('views.deliveries')}
      isCaptionHidden
      hasStickyFirstColumn
    />
  );
}

export function Deliveries() {
  const { data, viewer } = useArea();
  // The newest first: what is coming at the top, then what arrived last.
  const rows = data.deliveries
    .filter((d) => seesRecordsOf(d.buyer_company, viewer))
    .toSorted((a, b) => b.due_day - a.due_day);
  return <DeliveryTable rows={rows} />;
}

export function Stock() {
  const { t, data, viewer, nameOf, format } = useArea();
  const material = useMaterialCell();
  const rows = data.stock
    .filter((line) => seesRecordsOf(line.holder_company, viewer))
    .toSorted((a, b) => (daysOfCover(a) ?? Infinity) - (daysOfCover(b) ?? Infinity));
  const columns: readonly DataTableColumn<StockLine>[] = [
    {
      key: 'material',
      header: t('field.material'),
      cell: (s) => <div className="min-w-48">{material(s.material)}</div>,
    },
    {
      key: 'on',
      header: t('field.onHand'),
      align: 'end',
      cell: (s) => (
        <bdi className="whitespace-nowrap">{`${format.number(s.on_hand)} ${s.unit}`}</bdi>
      ),
    },
    {
      key: 'min',
      header: t('field.minimum'),
      align: 'end',
      cell: (s) => (
        <bdi className="whitespace-nowrap">{`${format.number(s.minimum)} ${s.unit}`}</bdi>
      ),
    },
    {
      key: 'cover',
      header: t('field.cover'),
      cell: (s) => {
        const days = daysOfCover(s);
        return days === undefined ? t('stock.noUse') : t('stock.days', { count: days });
      },
    },
    {
      key: 'state',
      header: t('field.status'),
      cell: (s) => {
        const days = daysOfCover(s);
        const soon = days !== undefined && days <= COVER_WARNING_DAYS;
        const below = s.on_hand < s.minimum;
        return (
          <div className="flex flex-col items-start gap-1">
            {soon && <Badge tone="danger">{t('stock.soon')}</Badge>}
            {below && <Badge tone="warning">{t('stock.below')}</Badge>}
            {!soon && !below && <Badge tone="success">{t('stock.ok')}</Badge>}
          </div>
        );
      },
    },
    {
      key: 'holder',
      header: t('field.holder'),
      cell: (s) => <bdi>{nameOf(s.holder_company)}</bdi>,
    },
    { key: 'place', header: t('field.place'), cell: (s) => <bdi>{s.storage_place}</bdi> },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(s) => s.id}
      caption={t('views.stock')}
      isCaptionHidden
    />
  );
}
