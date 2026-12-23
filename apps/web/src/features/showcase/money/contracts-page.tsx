import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import type { PageProps } from '../define-area';
import { Facts, LinkedRecords, RecordLink, Register, ShowcaseHeader, Timeline } from '../ui';
import { useViewer } from '../viewer';
import { contractViews, type ContractView, type Terms } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

/** Sum, what changed it and what secures it; VAT stands apart from the sum. */
function moneyTerms(
  terms: Terms,
  t: ReturnType<typeof useTranslation<'showcase-money'>>['t'],
  format: ReturnType<typeof useMoneyFormat>,
) {
  const amount = (label: string, value: number | null) =>
    value === null ? [] : [{ label, value: format.number(value) }];
  return [
    ...amount(t('contractSum'), terms.sum),
    ...amount(t('approvedValue'), terms.approved),
    ...amount(t('revisedSum'), terms.revised),
    ...amount(t('advance'), terms.advance),
    ...amount(t('performanceBond'), terms.bond),
    ...amount(t('retentionCapAmount'), terms.retentionCap),
    ...amount(t('damagesPerDay'), terms.damagesPerDay),
    ...amount(t('damagesCap'), terms.damagesCap),
    ...amount(t('vat'), terms.vat),
  ];
}

function ContractDetail({ contract }: { readonly contract: ContractView }) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={format.pick(contract.title, contract.title_ar)}
        breadcrumbs={[
          { label: t('contracts'), to: 'money/contracts' },
          { label: format.pick(contract.title, contract.title_ar) },
        ]}
      />
      <Facts
        facts={[
          { label: t('company'), value: companyName(contract.company) },
          { label: t('contractKind'), value: t(`kindsOfContract.${contract.kind}`) },
          {
            label: t('retentionRate'),
            value: t('retentionCapped', {
              number: format.number(contract.retention),
              cap: format.number(contract.retentionCapPct),
            }),
          },
          {
            label: t('defects'),
            value: t('months', { number: format.number(contract.defectsMonths) }),
          },
          { label: t('daysApproved'), value: format.number(contract.daysApproved) },
          { label: t('newEnd'), value: format.date(contract.newEnd) },
        ]}
      />
      {contract.terms ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">{t('termsOfContract')}</h2>
          <Facts facts={moneyTerms(contract.terms, t, format)} />
          <p className="text-sm text-text-muted">{t('amounts')}</p>
        </section>
      ) : (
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
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const contracts = contractViews(viewer, data);
  const record = contracts.find((contract) => contract.id === recordId);
  if (record) return <ContractDetail contract={record} />;
  const showsValues = contracts.some((c) => c.terms !== undefined);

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
        searchText={(c) => `${c.title} ${c.title_ar} ${companyName(c.company)}`}
        columns={[
          {
            key: 'title',
            header: t('title'),
            cell: (c) => (
              <RecordLink to={`money/contracts/${c.id}`}>
                {format.pick(c.title, c.title_ar)}
              </RecordLink>
            ),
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
                  cell: (c: ContractView) => (c.terms ? format.number(c.terms.sum) : ''),
                  sortBy: (c: ContractView) => c.terms?.sum ?? 0,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

export const ContractsPage = moneyPage(Contracts);
