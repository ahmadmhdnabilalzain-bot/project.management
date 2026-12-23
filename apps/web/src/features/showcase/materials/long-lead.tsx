import { Badge, DataTable, type DataTableColumn } from '../../../components/ui';
import { useArea } from './context';
import type { LongLead } from './model';
import { Picture } from './parts';
import { delayDays } from './rules';

export function LongLeadBoard() {
  const { t, data, nameOf, nameIn, dateOf, text } = useArea();
  const columns: readonly DataTableColumn<LongLead>[] = [
    {
      key: 'item',
      header: t('field.item'),
      cell: (item) => (
        <div className="flex min-w-64 items-start gap-3">
          <div className="w-20 shrink-0">
            <Picture name={item.picture} alt="" />
          </div>
          <div>
            <p className="font-semibold">
              <bdi>{nameIn(item)}</bdi>
            </p>
            <p className="text-xs text-text-muted">
              <bdi>{item.quantity}</bdi> · <bdi>{nameOf(item.supplier_company)}</bdi>
            </p>
            <p className="text-xs">
              <bdi>{text(item.note)}</bdi>
            </p>
          </div>
        </div>
      ),
    },
    ...(['ordered', 'factory_test', 'shipped', 'due_on_site'] as const).map(
      (key): DataTableColumn<LongLead> => ({
        key,
        header: t(`stage.${key}`),
        cell: (item) => {
          const stage = item.stages.find((s) => s.key === key);
          return stage === undefined ? (
            '–'
          ) : (
            <div className="whitespace-nowrap">
              <p>{dateOf(stage.day)}</p>
              <p className="text-xs text-text-muted">
                {t(stage.done ? 'longlead.done' : 'longlead.planned')}
              </p>
            </div>
          );
        },
      }),
    ),
    {
      key: 'needed',
      header: t('field.needed'),
      cell: (item) => <span className="whitespace-nowrap">{dateOf(item.needed_day)}</span>,
    },
    {
      key: 'delay',
      header: t('field.delay'),
      cell: (item) => {
        const days = delayDays(item);
        return (
          <Badge tone={days > 0 ? 'danger' : 'success'}>
            {days > 0 ? t('longlead.late', { count: days }) : t('longlead.onTime')}
          </Badge>
        );
      },
    },
  ];
  return (
    <DataTable
      columns={columns}
      rows={data.longLead}
      getRowId={(i) => i.id}
      caption={t('views.longlead')}
      isCaptionHidden
    />
  );
}
