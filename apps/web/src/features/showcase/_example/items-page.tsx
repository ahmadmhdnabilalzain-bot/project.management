/**
 * The pattern of a showcase page: the YAML read once through a zod schema, a register, and a
 * detail page at `<page>/<record id>`. A real area takes its words from its own locale files with
 * `withNamespace`, as any feature does.
 */
import items from './items.yaml';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import type { PageProps } from '../define-area';
import { asDate, useSeed } from '../seed';
import {
  Facts,
  LinkedRecords,
  RecordLink,
  Register,
  ShowcaseHeader,
  StatusPill,
  Timeline,
} from '../ui';

const schema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.enum(['open', 'closed']),
      due_date: z.string(),
      amount_aed: z.number(),
    }),
  ),
});

const parse = (value: unknown) => schema.parse(value);

export function ItemsPage({ recordId }: PageProps) {
  const format = useFormatters();
  const data = useSeed(items, parse);
  const record = data.items.find((item) => item.id === recordId);
  const status = (value: 'open' | 'closed') => (
    <StatusPill tone={value === 'open' ? 'warning' : 'success'}>{value}</StatusPill>
  );

  if (record) {
    return (
      <div className="flex flex-col gap-4">
        <ShowcaseHeader title={record.title} subtitle={status(record.status)} />
        <Facts facts={[{ label: 'Due', value: format.date(asDate(record.due_date)) }]} />
        <Timeline
          steps={[{ id: 'due', when: format.date(asDate(record.due_date)), title: 'Due' }]}
        />
        <LinkedRecords refId={`_example/items/${record.id}`} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title="Items" />
      <Register
        caption="Items"
        rows={data.items}
        getRowId={(item) => item.id}
        searchText={(item) => `${item.id} ${item.title}`}
        filters={[
          {
            key: 'status',
            label: 'Status',
            options: [
              { value: 'open', label: 'open' },
              { value: 'closed', label: 'closed' },
            ],
            valueOf: (item) => item.status,
          },
        ]}
        columns={[
          {
            key: 'title',
            header: 'Title',
            cell: (item) => <RecordLink to={`_example/items/${item.id}`}>{item.title}</RecordLink>,
            sortBy: (item) => item.title,
          },
          { key: 'status', header: 'Status', cell: (item) => status(item.status) },
          {
            key: 'amount',
            header: 'AED',
            align: 'end',
            cell: (item) => format.number(item.amount_aed),
            sortBy: (item) => item.amount_aed,
          },
        ]}
      />
    </div>
  );
}
