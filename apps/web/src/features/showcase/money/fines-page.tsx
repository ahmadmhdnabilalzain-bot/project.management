import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import { Figures, Register, ShowcaseHeader, StatusPill, type BadgeTone } from '../ui';
import { useViewer } from '../viewer';
import { fineViews, type FineView } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const tone = (fine: FineView): BadgeTone =>
  fine.status === 'paid' ? 'success' : fine.daysLate > 0 ? 'danger' : 'warning';
const STATUSES = ['to_pay', 'appealed', 'paid'] as const;

function Fines() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const fines = fineViews(viewer, data);
  const showsAmounts = fines.some((fine) => fine.amount !== undefined);
  const count = (of: (fine: FineView) => boolean) => format.number(fines.filter(of).length);

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('fines')}
        description={`${t('finesHint')} ${showsAmounts ? t('amounts') : t('finesNoAmounts')}`}
      />
      <Figures
        tiles={[
          { label: t('openFines'), value: count((f) => f.status === 'to_pay') },
          { label: t('lateFines'), value: count((f) => f.daysLate > 0) },
          { label: t('appealedFines'), value: count((f) => f.status === 'appealed') },
          ...(showsAmounts
            ? [
                {
                  label: t('finesAmount'),
                  value: format.number(fines.reduce((sum, f) => sum + (f.amount ?? 0), 0)),
                },
              ]
            : []),
        ]}
      />
      <Register
        caption={t('fines')}
        rows={fines}
        getRowId={(f) => f.id}
        searchText={(f) => `${f.number} ${f.cause} ${f.cause_ar} ${companyName(f.responsible)}`}
        filters={[
          {
            key: 'status',
            label: t('status'),
            options: STATUSES.map((value) => ({ value, label: t(`fineStatus.${value}`) })),
            valueOf: (f) => f.status,
          },
        ]}
        columns={[
          { key: 'number', header: t('number'), cell: (f) => f.number, sortBy: (f) => f.number },
          { key: 'cause', header: t('cause'), cell: (f) => format.pick(f.cause, f.cause_ar) },
          {
            key: 'due',
            header: t('due'),
            cell: (f) => format.date(f.due),
            sortBy: (f) => f.due,
          },
          {
            key: 'status',
            header: t('status'),
            cell: (f) => <StatusPill tone={tone(f)}>{t(`fineStatus.${f.status}`)}</StatusPill>,
          },
          { key: 'authority', header: t('authority'), cell: (f) => companyName(f.authority) },
          { key: 'responsible', header: t('responsible'), cell: (f) => companyName(f.responsible) },
          ...(showsAmounts
            ? [
                {
                  key: 'amount',
                  header: t('amount'),
                  align: 'end' as const,
                  cell: (f: FineView) => (f.amount === undefined ? '' : format.number(f.amount)),
                  sortBy: (f: FineView) => f.amount ?? 0,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

export const FinesPage = moneyPage(Fines);
