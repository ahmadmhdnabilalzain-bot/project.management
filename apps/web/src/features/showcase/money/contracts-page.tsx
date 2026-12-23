import { useTranslation } from 'react-i18next';
import type { PageProps } from '../define-area';
import { Facts, LinkedRecords, RecordLink, Register, ShowcaseHeader, Timeline } from '../ui';
import { useViewer } from '../viewer';
import { contractViews, type ContractView } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const kindKey = (kind: string) =>
  kind === 'consultant_agreement' ? 'consultant_agreement' : 'main_contract';

function ContractDetail({ contract }: { readonly contract: ContractView }) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={contract.title}
        breadcrumbs={[{ label: t('contracts'), to: 'money/contracts' }, { label: contract.title }]}
      />
      <Facts
        facts={[
          { label: t('company'), value: companyName(contract.company) },
          { label: t('contractKind'), value: t(`kindsOfContract.${kindKey(contract.kind)}`) },
          ...(contract.value === undefined
            ? []
            : [{ label: t('contractSum'), value: format.number(contract.value) }]),
          {
            label: t('retentionRate'),
            value: t('percent', { number: format.number(contract.retention) }),
          },
          {
            label: t('defects'),
            value: t('months', { number: format.number(contract.defectsMonths) }),
          },
        ]}
      />
      {contract.value === undefined && (
        <p className="text-sm text-text-muted">{t('contractsNoValues')}</p>
      )}
      <Timeline
        steps={[
          { id: 'start', when: format.date(contract.start), title: t('start') },
          { id: 'end', when: format.date(contract.end), title: t('end') },
        ]}
      />
      <LinkedRecords refId={`money/contracts/${contract.id}`} />
    </div>
  );
}

function Contracts({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const data = useMoney();
  const viewer = useViewer();
  if (!viewer) return null;
  const contracts = contractViews(viewer, data);
  const record = contracts.find((contract) => contract.id === recordId);
  if (record) return <ContractDetail contract={record} />;
  const showsValues = contracts.some((c) => c.value !== undefined);

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('contracts')}
        description={`${t('contractsHint')} ${showsValues ? t('amounts') : t('contractsNoValues')}`}
      />
      <Register
        caption={t('contracts')}
        rows={contracts}
        getRowId={(c) => c.id}
        searchText={(c) => `${c.title} ${companyName(c.company)}`}
        columns={[
          {
            key: 'title',
            header: t('title'),
            cell: (c) => <RecordLink to={`money/contracts/${c.id}`}>{c.title}</RecordLink>,
          },
          { key: 'company', header: t('company'), cell: (c) => companyName(c.company) },
          {
            key: 'end',
            header: t('end'),
            cell: (c) => format.date(c.end),
            sortBy: (c) => c.end,
          },
          ...(showsValues
            ? [
                {
                  key: 'value',
                  header: t('value'),
                  align: 'end' as const,
                  cell: (c: ContractView) => (c.value === undefined ? '' : format.number(c.value)),
                  sortBy: (c: ContractView) => c.value ?? 0,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

export const ContractsPage = moneyPage(Contracts);
