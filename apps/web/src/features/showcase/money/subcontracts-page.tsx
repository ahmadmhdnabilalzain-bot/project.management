import { useTranslation } from 'react-i18next';
import { Figures, Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { ownMoney } from './access';
import { contractOf, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

function Subcontracts() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const data = useMoney();
  const viewer = useViewer();
  if (!viewer) return null;
  const rows = ownMoney(viewer, data).subcontracts.map((sub) => ({
    ...sub,
    title: contractOf(sub.contract)?.title ?? sub.contract,
    value: contractOf(sub.contract)?.amount_aed ?? 0,
  }));
  type Row = (typeof rows)[number];
  const amount = (key: string, header: string, of: (row: Row) => number) => ({
    key,
    header,
    align: 'end' as const,
    cell: (row: Row) => format.number(of(row)),
    sortBy: of,
  });
  const total = (of: (row: Row) => number) => format.number(rows.reduce((s, r) => s + of(r), 0));

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('subcontracts')}
        description={`${t('subcontractsHint')} ${t('amounts')}`}
      />
      <Figures
        tiles={[
          { label: t('value'), value: total((r) => r.value) },
          { label: t('certifiedColumn'), value: total((r) => r.certified_aed) },
          { label: t('paid'), value: total((r) => r.paid_aed) },
          { label: t('toPay'), value: total((r) => r.certified_aed - r.paid_aed) },
        ]}
      />
      <Register
        caption={t('subcontracts')}
        rows={rows}
        getRowId={(row) => row.contract}
        searchText={(row) => `${row.title} ${row.package}`}
        columns={[
          { key: 'title', header: t('title'), cell: (r) => r.title, sortBy: (r) => r.title },
          {
            key: 'package',
            header: t('package'),
            cell: (r) => r.package,
            sortBy: (r) => r.package,
          },
          amount('value', t('value'), (r) => r.value),
          amount('certified', t('certifiedColumn'), (r) => r.certified_aed),
          amount('paid', t('paid'), (r) => r.paid_aed),
          amount('due', t('toPay'), (r) => r.certified_aed - r.paid_aed),
        ]}
      />
    </div>
  );
}

export const SubcontractsPage = moneyPage(Subcontracts);
