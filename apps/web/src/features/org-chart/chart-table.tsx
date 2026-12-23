import type { OrgChartCompany } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { DataTable } from '../../components/ui';
import { companyName, seatName } from './names';

/** The same chart as rows, for searching by eye and for a screen reader that prefers a table. */
export function ChartTable({
  companies,
  isArabic,
}: {
  readonly companies: readonly OrgChartCompany[];
  readonly isArabic: boolean;
}) {
  const { t } = useTranslation('org-chart');
  const rows = companies.flatMap((company) =>
    company.seats.map((seat) => ({ company, seat, holder: seat.holders[0] })),
  );
  return (
    <DataTable
      caption={t('tableCaption')}
      isCaptionHidden
      getRowId={(row) => row.seat.id}
      rows={rows}
      columns={[
        {
          key: 'company',
          header: t('columns.company'),
          cell: (row) => <bdi>{companyName(row.company, isArabic).text}</bdi>,
        },
        {
          key: 'seat',
          header: t('columns.seat'),
          cell: (row) => <bdi>{seatName(row.seat, isArabic)}</bdi>,
        },
        {
          key: 'name',
          header: t('columns.name'),
          cell: (row) => (row.holder ? <bdi>{row.holder.name}</bdi> : t('vacant')),
        },
        {
          key: 'contact',
          header: t('columns.contact'),
          cell: (row) => (
            <span dir="ltr">
              {[row.holder?.workPhone, row.holder?.workEmail].filter(Boolean).join(' · ')}
            </span>
          ),
        },
      ]}
    />
  );
}
