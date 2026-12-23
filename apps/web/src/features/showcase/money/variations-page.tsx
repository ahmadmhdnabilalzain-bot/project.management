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
} from '../ui';
import { useViewer } from '../viewer';
import { contractViews, variationViews, type VariationView } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

const tones: Record<VariationView['status'], BadgeTone> = {
  approved: 'success',
  awaiting_owner: 'warning',
  under_assessment: 'info',
  rejected: 'neutral',
};
const STATUSES = ['awaiting_owner', 'under_assessment', 'approved', 'rejected'] as const;

/** The developer's own answer: given, refused, or still to come. */
const approvalOf = (status: VariationView['status']) =>
  status === 'approved' ? 'given' : status === 'rejected' ? 'refused' : 'pending';

function VariationDetail({ variation }: { readonly variation: VariationView }) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const { money } = variation;
  const value = (amount: number | null) => (amount === null ? t('notYet') : format.number(amount));
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={format.pick(variation.title, variation.title_ar)}
        breadcrumbs={[
          { label: t('variations'), to: 'money/variations' },
          { label: variation.number },
        ]}
        subtitle={
          <StatusPill tone={tones[variation.status]}>
            {t(`variationStatus.${variation.status}`)}
          </StatusPill>
        }
      />
      <Facts
        facts={[
          { label: t('number'), value: variation.number },
          { label: t('contractor'), value: companyName(variation.contractor) },
          { label: t('cause'), value: t(`causes.${variation.cause}`) },
          { label: t('holder'), value: t(`holders.${variation.holder}`) },
          { label: t('approval'), value: t(`approvals.${approvalOf(variation.status)}`) },
          { label: t('daysClaimed'), value: format.number(variation.days_claimed) },
          {
            label: t('daysAllowed'),
            value:
              variation.days_assessed === null
                ? t('notYet')
                : format.number(variation.days_assessed),
          },
          ...(money
            ? [
                { label: t('quoted'), value: format.number(money.quoted) },
                { label: t('assessed'), value: value(money.assessed) },
                { label: t('approved'), value: value(money.approved) },
              ]
            : []),
        ]}
      />
      <p className="text-sm text-text-muted">{money ? t('amounts') : t('variationPriced')}</p>
      <Timeline
        steps={[
          { id: 'raised', when: format.date(variation.raised), title: t('timeline.raised') },
          ...(variation.decided
            ? [
                {
                  id: 'decided',
                  when: format.date(variation.decided),
                  title: t('timeline.decided'),
                },
              ]
            : []),
        ]}
      />
      <LinkedRecords refId={`money/variations/${variation.id}`} />
    </div>
  );
}

function Variations({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const variations = variationViews(viewer, data);
  const record = variations.find((variation) => variation.id === recordId);
  if (record) return <VariationDetail variation={record} />;

  const extended = contractViews(viewer, data).filter(
    (c) => c.kind === 'main_contract' && c.daysApproved > 0,
  );
  const showsMoney = variations.some((v) => v.money);
  const approved = variations.filter((v) => v.status === 'approved');
  const waiting = variations.filter((v) => v.status === 'awaiting_owner');
  const assessing = variations.filter((v) => v.status === 'under_assessment');
  const sum = (amounts: readonly number[]) =>
    format.number(amounts.reduce((total, each) => total + each, 0));

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('variations')}
        description={showsMoney ? `${t('variationsHint')} ${t('amounts')}` : t('variationPriced')}
      />
      <Figures
        tiles={[
          { label: t('variationStatus.approved'), value: format.number(approved.length) },
          { label: t('variationStatus.awaiting_owner'), value: format.number(waiting.length) },
          {
            label: t('variationStatus.under_assessment'),
            value: format.number(assessing.length),
          },
          { label: t('daysAdded'), value: sum(approved.map((v) => v.days_assessed ?? 0)) },
          ...(showsMoney
            ? [
                {
                  label: t('approvedValue'),
                  value: sum(approved.map((v) => v.money?.approved ?? 0)),
                },
                {
                  label: t('pendingValue'),
                  value: sum(
                    [...waiting, ...assessing].map(
                      (v) => v.money?.assessed ?? v.money?.quoted ?? 0,
                    ),
                  ),
                },
              ]
            : []),
        ]}
      />
      {extended.length > 0 && (
        <p>
          {extended.map((c) => (
            <span key={c.id} className="block">
              {t('extension', {
                company: companyName(c.company),
                days: format.number(c.daysApproved),
                from: format.date(c.end),
                to: format.date(c.newEnd),
              })}
            </span>
          ))}
          <span className="block text-sm text-text-muted">
            {t('extensionHint')} <RecordLink to="site/programme">{t('seeOutlook')}</RecordLink>
          </span>
        </p>
      )}
      <Register
        caption={t('variations')}
        rows={variations}
        getRowId={(v) => v.id}
        searchText={(v) => `${v.number} ${v.title} ${v.title_ar}`}
        filters={[
          {
            key: 'status',
            label: t('status'),
            options: STATUSES.map((value) => ({ value, label: t(`variationStatus.${value}`) })),
            valueOf: (v) => v.status,
          },
        ]}
        columns={[
          {
            key: 'number',
            header: t('number'),
            cell: (v) => <RecordLink to={`money/variations/${v.id}`}>{v.number}</RecordLink>,
            sortBy: (v) => v.number,
          },
          {
            key: 'title',
            header: t('title'),
            cell: (v) => format.pick(v.title, v.title_ar),
            sortBy: (v) => v.title,
          },
          { key: 'cause', header: t('cause'), cell: (v) => t(`causes.${v.cause}`) },
          {
            key: 'status',
            header: t('status'),
            cell: (v) => (
              <StatusPill tone={tones[v.status]}>{t(`variationStatus.${v.status}`)}</StatusPill>
            ),
          },
          { key: 'holder', header: t('holder'), cell: (v) => t(`holders.${v.holder}`) },
          {
            key: 'approval',
            header: t('approval'),
            cell: (v) => t(`approvals.${approvalOf(v.status)}`),
          },
          {
            key: 'days',
            header: t('daysClaimed'),
            align: 'end',
            cell: (v) => format.number(v.days_claimed),
            sortBy: (v) => v.days_claimed,
          },
          ...(showsMoney
            ? [
                {
                  key: 'quoted',
                  header: t('quoted'),
                  align: 'end' as const,
                  cell: (v: VariationView) => (v.money ? format.number(v.money.quoted) : '—'),
                  sortBy: (v: VariationView) => v.money?.quoted ?? 0,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

export const VariationsPage = moneyPage(Variations);
