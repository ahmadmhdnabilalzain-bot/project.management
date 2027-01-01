import { Register, type RegisterColumn, ShowcaseHeader, StatusPill } from '../ui';
import { type LongLead, STAGES } from './model';
import { Picture } from './parts';
import { delayDays } from './rules';
import { useMaterials } from './use-materials';

export function LongLeadPage() {
  const { t, viewer, long_lead: items, nameOf, nameIn, date, pick } = useMaterials();
  if (!viewer) return null;
  const stages = STAGES.map((key): RegisterColumn<LongLead> => ({
    key,
    header: t(`stage.${key}`),
    cell: (item) => {
      const stage = item.stages.find((s) => s.key === key);
      if (!stage) return '–';
      return (
        <div className="whitespace-nowrap">
          <p>{date(stage.date)}</p>
          <p className="text-xs text-text-muted">
            {t(stage.done ? 'longlead.done' : 'longlead.planned')}
          </p>
        </div>
      );
    },
  }));
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('pages.longlead')} />
      <Register
        caption={t('pages.longlead')}
        rows={items}
        getRowId={(i) => i.id}
        searchText={(i) => `${nameIn(i)} ${nameOf(i.supplier_company)}`}
        columns={[
          {
            key: 'item',
            header: t('field.item'),
            cell: (item) => (
              <div className="flex min-w-56 items-start gap-3">
                <div className="w-20 shrink-0">
                  <Picture name={item.picture} alt="" />
                </div>
                <div>
                  <p className="font-semibold">
                    <bdi>{nameIn(item)}</bdi>
                  </p>
                  <p className="text-xs text-text-muted">
                    <bdi>{pick(item.quantity, item.quantity_ar)}</bdi> ·{' '}
                    <bdi>{nameOf(item.supplier_company)}</bdi>
                  </p>
                  <p className="text-xs">
                    <bdi>{pick(item.note, item.note_ar)}</bdi>
                  </p>
                </div>
              </div>
            ),
            sortBy: (item) => nameIn(item),
          },
          {
            key: 'needed',
            header: t('field.needed'),
            cell: (item) => <span className="whitespace-nowrap">{date(item.needed_date)}</span>,
            sortBy: (item) => item.needed_day,
          },
          {
            key: 'delay',
            header: t('field.delay'),
            cell: (item) => {
              const days = delayDays(item);
              return (
                <StatusPill tone={days > 0 ? 'danger' : 'success'}>
                  {days > 0 ? t('longlead.late', { count: days }) : t('longlead.onTime')}
                </StatusPill>
              );
            },
            sortBy: delayDays,
          },
          // The dates of the stages last: a narrow screen keeps what is needed and how late.
          ...stages,
        ]}
      />
    </div>
  );
}
