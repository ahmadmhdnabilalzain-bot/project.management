import { useTranslation } from 'react-i18next';
import { Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { quantityRows } from './access';
import { companyName, useMoney, type Quantity } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const share = (row: Quantity): number => Math.round((row.done / row.quantity) * 100);

function Quantities() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const data = useMoney();
  const viewer = useViewer();
  if (!viewer) return null;
  const rows = quantityRows(viewer, data);
  const packages = [...new Set(rows.map((row) => row.package))];
  const contractors = [...new Set(rows.map((row) => row.contractor))];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('quantities')} description={t('quantitiesHint')} />
      <Register
        caption={t('quantities')}
        rows={rows}
        getRowId={(row) => row.id}
        searchText={(row) => `${row.package} ${row.item}`}
        filters={[
          {
            key: 'package',
            label: t('package'),
            options: packages.map((value) => ({ value, label: value })),
            valueOf: (row) => row.package,
          },
          {
            key: 'contractor',
            label: t('contractor'),
            options: contractors.map((id) => ({ value: id, label: companyName(id) })),
            valueOf: (row) => row.contractor,
          },
        ]}
        columns={[
          { key: 'item', header: t('item'), cell: (r) => r.item, sortBy: (r) => r.item },
          {
            key: 'package',
            header: t('package'),
            cell: (r) => r.package,
            sortBy: (r) => r.package,
          },
          { key: 'unit', header: t('unit'), cell: (r) => t(`units.${r.unit}`) },
          {
            key: 'quantity',
            header: t('inContract'),
            align: 'end',
            cell: (r) => format.number(r.quantity),
          },
          { key: 'done', header: t('done'), align: 'end', cell: (r) => format.number(r.done) },
          {
            key: 'progress',
            header: t('progress'),
            align: 'end',
            cell: (r) => t('percent', { number: format.number(share(r)) }),
            sortBy: share,
          },
        ]}
      />
    </div>
  );
}

export const QuantitiesPage = moneyPage(Quantities);
