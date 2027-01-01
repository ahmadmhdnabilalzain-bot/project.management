import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import type { PageProps } from '../define-area';
import {
  Facts,
  Figures,
  LinkedRecords,
  RecordLink,
  Register,
  ShowcaseHeader,
  StatusPill,
  Timeline,
  type BadgeTone,
  type RegisterColumn,
} from '../ui';
import { useViewer } from '../viewer';
import { claimViews, type ClaimView } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const tone = (claim: ClaimView): BadgeTone =>
  claim.stage === 'paid' ? 'success' : claim.daysLate > 0 ? 'danger' : 'info';

/** The month the claim is for, and how it stands against its due day, in words. */
function useClaimText() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  return {
    monthOf: (claim: ClaimView) =>
      t('monthOf', {
        month: new Intl.DateTimeFormat(format.locale, {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(`${claim.submitted}T00:00:00Z`)),
        number: format.number(claim.month),
      }),
    lateness: (claim: ClaimView) =>
      claim.daysEarly > 0
        ? t('paidEarly', { count: claim.daysEarly })
        : format.number(claim.daysLate),
  };
}

function ClaimDetail({ claim }: { readonly claim: ClaimView }) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const { monthOf, lateness } = useClaimText();
  const { money } = claim;
  const steps = [
    { id: 'submitted', day: claim.submitted, title: t('timeline.submitted') },
    ...(claim.certified
      ? [{ id: 'certified', day: claim.certified, title: t('timeline.certified') }]
      : []),
    {
      id: 'due',
      day: claim.due,
      title: t(claim.stage === 'submitted' ? 'timeline.certificationDue' : 'timeline.paymentDue'),
    },
    ...(claim.paid ? [{ id: 'paid', day: claim.paid, title: t('timeline.paid') }] : []),
  ].sort((a, b) => a.day.localeCompare(b.day));

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={claim.number}
        breadcrumbs={[{ label: t('claims'), to: 'money/claims' }, { label: claim.number }]}
        subtitle={<StatusPill tone={tone(claim)}>{t(`stages.${claim.stage}`)}</StatusPill>}
      />
      <Facts
        facts={[
          { label: t('contractor'), value: companyName(claim.contractor) },
          { label: t('month'), value: monthOf(claim) },
          { label: t('holder'), value: t(`holders.${claim.holder}`) },
          { label: t('due'), value: format.date(claim.due) },
          { label: t('daysLate'), value: lateness(claim) },
          ...(money
            ? [
                { label: t('previous'), value: format.number(money.previous) },
                { label: t('gross'), value: format.number(money.gross) },
                { label: t('retention'), value: format.number(money.retention) },
                { label: t('recovery'), value: format.number(money.recovery) },
                { label: t('net'), value: format.number(money.net) },
                { label: t('certificate'), value: money.certificate ?? t('notYet') },
              ]
            : []),
        ]}
      />
      <p className="text-sm text-text-muted">{money ? t('amounts') : t('claimsNoAmounts')}</p>
      <Timeline
        steps={steps.map((s) => ({ id: s.id, when: format.date(s.day), title: s.title }))}
      />
      <LinkedRecords refId={`money/claims/${claim.id}`} />
    </div>
  );
}

function Claims({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const { monthOf, lateness } = useClaimText();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const claims = claimViews(viewer, data);
  const record = claims.find((claim) => claim.id === recordId);
  if (record) return <ClaimDetail claim={record} />;

  const open = claims.filter((claim) => claim.stage !== 'paid');
  const overdue = open.filter((claim) => claim.daysLate > 0);
  const showsMoney = claims.some((claim) => claim.money);
  const amount = (key: 'gross' | 'retention' | 'recovery' | 'net'): RegisterColumn<ClaimView> => ({
    key,
    header: t(key),
    align: 'end',
    cell: (claim) => (claim.money ? format.number(claim.money[key]) : ''),
    sortBy: (claim) => claim.money?.[key] ?? 0,
  });
  const contractors = [...new Set(claims.map((claim) => claim.contractor))];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('claims')}
        description={showsMoney ? `${t('claimsHint')} ${t('amounts')}` : t('claimsNoAmounts')}
      />
      <Figures
        tiles={[
          {
            label: t('awaitingCertification'),
            value: format.number(open.filter((c) => c.stage === 'submitted').length),
          },
          {
            label: t('awaitingPayment'),
            value: format.number(open.filter((c) => c.stage === 'certified').length),
          },
          { label: t('overdue'), value: format.number(overdue.length) },
          showsMoney
            ? {
                label: t('overdueAmount'),
                value: format.number(
                  overdue
                    .filter((c) => c.stage === 'certified')
                    .reduce((sum, c) => sum + (c.money?.net ?? 0), 0),
                ),
              }
            : {
                label: t('longestDelay'),
                value: format.number(Math.max(0, ...overdue.map((c) => c.daysLate))),
              },
        ]}
      />
      {claims.length > 0 && (
        <p className="text-sm text-text-muted">
          {t('earlierClaims', {
            month: format.number(Math.min(...claims.map((claim) => claim.month))),
          })}
        </p>
      )}
      <Register
        caption={t('claims')}
        // What is still unpaid comes first, the latest first; paid claims follow, newest first.
        rows={claims.toSorted(
          (a, b) =>
            Number(a.stage === 'paid') - Number(b.stage === 'paid') ||
            (a.stage === 'paid'
              ? b.submitted.localeCompare(a.submitted)
              : b.daysLate - a.daysLate || a.due.localeCompare(b.due)),
        )}
        getRowId={(claim) => claim.id}
        searchText={(claim) => `${claim.number} ${companyName(claim.contractor)}`}
        filters={[
          {
            key: 'stage',
            label: t('stage'),
            options: (['submitted', 'certified', 'paid'] as const).map((value) => ({
              value,
              label: t(`stages.${value}`),
            })),
            valueOf: (claim) => claim.stage,
          },
          {
            key: 'late',
            label: t('daysLate'),
            options: [
              { value: 'late', label: t('late') },
              { value: 'on-time', label: t('onTime') },
            ],
            valueOf: (claim) => (claim.daysLate > 0 ? 'late' : 'on-time'),
          },
          ...(contractors.length > 1
            ? [
                {
                  key: 'contractor',
                  label: t('contractor'),
                  options: contractors.map((id) => ({ value: id, label: companyName(id) })),
                  valueOf: (claim: ClaimView) => claim.contractor,
                },
              ]
            : []),
        ]}
        columns={[
          {
            key: 'number',
            header: t('number'),
            cell: (claim) => (
              <RecordLink to={`money/claims/${claim.id}`}>{claim.number}</RecordLink>
            ),
            sortBy: (claim) => claim.number,
          },
          ...(contractors.length > 1
            ? [
                {
                  key: 'contractor',
                  header: t('contractor'),
                  cell: (claim: ClaimView) => companyName(claim.contractor),
                },
              ]
            : []),
          {
            key: 'month',
            header: t('month'),
            cell: (claim) => monthOf(claim),
            sortBy: (claim) => claim.submitted,
          },
          {
            key: 'stage',
            header: t('stage'),
            cell: (claim) => (
              <StatusPill tone={tone(claim)}>{t(`stages.${claim.stage}`)}</StatusPill>
            ),
          },
          {
            key: 'submitted',
            header: t('submitted'),
            cell: (claim) => format.date(claim.submitted),
            sortBy: (claim) => claim.submitted,
          },
          {
            key: 'due',
            header: t('due'),
            cell: (claim) => format.date(claim.due),
            sortBy: (claim) => claim.due,
          },
          {
            key: 'late',
            header: t('daysLate'),
            align: 'end',
            cell: (claim) => lateness(claim),
            sortBy: (claim) => claim.daysLate,
          },
          ...(showsMoney ? [amount('gross'), amount('net')] : []),
        ]}
      />
    </div>
  );
}

export const ClaimsPage = moneyPage(Claims);
