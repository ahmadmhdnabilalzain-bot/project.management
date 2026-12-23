import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import { Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { quantityRows } from './access';
import { companyName, useMoney, type Quantity } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const share = (row: Quantity): number => Math.round((row.done / row.quantity) * 100);

function Quantities() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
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
        searchText={(row) => `${row.package} ${row.item} ${row.package_ar} ${row.item_ar}`}
        filters={[
          {
            key: 'package',
            label: t('package'),
            options: packages.map((value) => ({
              value,
              label: format.pick(value, rows.find((r) => r.package === value)?.package_ar ?? value),
            })),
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
          {
            key: 'item',
            header: t('item'),
            cell: (r) => format.pick(r.item, r.item_ar),
            sortBy: (r) => r.item,
          },
          {
            key: 'package',
            header: t('package'),
            cell: (r) => format.pick(r.package, r.package_ar),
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
