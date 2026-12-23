/** The register of approvals, and one approval with its trail, conditions and source. */
import { useTranslation } from 'react-i18next';
import type { PageProps } from '../define-area';
import {
  Facts,
  LinkedRecords,
  RecordLink,
  Register,
  ShowcaseHeader,
  StatusPill,
  Timeline,
  type TimelineStep,
} from '../ui';
import { useViewer } from '../viewer';
import { CATEGORIES, STAGES, type Approval } from './model';
import { Section } from './parts';
import { blockedBy, feeFor, STATES, stateOf, waitingOn } from './rules';
import { STATE_TONES, useAuthority } from './use-authority';

export function RegisterPage({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-authority');
  const data = useAuthority();
  const record = data.approvals.find((each) => each.id === recordId);
  if (record) return <Detail record={record} />;
  const { approvals, title, day, authority, company } = data;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('register')} />
      <Register
        caption={t('register')}
        rows={approvals}
        getRowId={(each) => each.id}
        searchText={(each) =>
          `${each.reference ?? ''} ${each.title} ${each.title_ar} ${authority(each.authority)}`
        }
        filters={[
          {
            key: 'status',
            label: t('status'),
            options: STATES.map((value) => ({ value, label: t(`state.${value}`) })),
            valueOf: stateOf,
          },
          {
            key: 'stage',
            label: t('stageLabel'),
            options: STAGES.map((value) => ({ value, label: t(`stage.${value}`) })),
            valueOf: (each) => each.stage,
          },
          {
            key: 'subject',
            label: t('subject'),
            options: CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) })),
            valueOf: (each) => each.category,
          },
        ]}
        columns={[
          {
            key: 'title',
            header: t('approval'),
            cell: (each) => (
              <span className="inline-block min-w-36 lg:min-w-44">
                <RecordLink to={`authority/register/${each.id}`} isWrapping>
                  {title(each)}
                </RecordLink>
              </span>
            ),
            sortBy: title,
          },
          {
            key: 'status',
            header: t('status'),
            cell: (each) => (
              <StatusPill tone={STATE_TONES[stateOf(each)]}>
                {t(`state.${stateOf(each)}`)}
              </StatusPill>
            ),
          },
          {
            key: 'until',
            header: t('validUntil'),
            cell: (each) => day(each.valid_until_date),
            sortBy: (each) => each.valid_until_day ?? Number.MAX_SAFE_INTEGER,
          },
          {
            key: 'reference',
            header: t('reference'),
            cell: (each) => <bdi>{each.reference ?? '—'}</bdi>,
            sortBy: (each) => each.reference ?? '',
          },
          { key: 'authority', header: t('authority'), cell: (each) => authority(each.authority) },
          { key: 'by', header: t('obtainedBy'), cell: (each) => company(each.obtained_by) },
        ]}
      />
    </div>
  );
}

function Detail({ record }: { readonly record: Approval }) {
  const { t } = useTranslation('showcase-authority');
  const { approvals, format, say, title, day, authority, company } = useAuthority();
  const viewer = useViewer();
  const state = stateOf(record);
  const amount = viewer ? feeFor(record, viewer) : undefined;
  const fee = t(`fee.${record.fee_status}`);
  const steps: TimelineStep[] = [
    ...(record.submitted_date
      ? [{ id: 'sent', when: day(record.submitted_date), title: t('sent') }]
      : []),
    ...(record.decided_date
      ? [
          {
            id: 'answer',
            when: day(record.decided_date),
            title: record.status === 'returned' ? t('state.returned') : t('given'),
          },
        ]
      : []),
    ...(record.valid_until_date
      ? [{ id: 'ends', when: day(record.valid_until_date), title: t('validUntil') }]
      : []),
    ...(record.status === 'obtained'
      ? []
      : [{ id: 'need', when: day(record.needed_date), title: t('neededBy') }]),
  ];
  const waits = waitingOn(record, approvals);
  const blocks = blockedBy(record, approvals);
  const related = (items: readonly Approval[]) => (
    <ul className="flex flex-col gap-1">
      {items.map((each) => (
        <li key={each.id}>
          <RecordLink to={`authority/register/${each.id}`}>{title(each)}</RecordLink>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={title(record)}
        subtitle={
          <span className="self-start">
            <StatusPill tone={STATE_TONES[state]}>{t(`state.${state}`)}</StatusPill>
          </span>
        }
      />
      <Facts
        facts={[
          { label: t('reference'), value: <bdi>{record.reference ?? '—'}</bdi> },
          { label: t('authority'), value: authority(record.authority) },
          { label: t('obtainedBy'), value: company(record.obtained_by) },
          { label: t('stageLabel'), value: t(`stage.${record.stage}`) },
          { label: t('subject'), value: t(`category.${record.category}`) },
          {
            label: t('feeLabel'),
            value:
              amount === undefined ? fee : `${fee} · ${format.number(amount)} ${t('currency')}`,
          },
        ]}
      />
      {record.comments.length > 0 && (
        <Section title={t('comments')}>
          <ul className="flex flex-col gap-2">
            {record.comments.map((comment) => (
              <li key={comment.en}>
                <p>{say(comment)}</p>
                <p className="text-sm text-text-muted">
                  {t('ownerDue', { owner: company(comment.owner), due: day(comment.due_date) })}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {record.conditions.length > 0 && (
        <Section title={t('conditions')}>
          <ul className="ms-5 list-disc">
            {record.conditions.map((condition) => (
              <li key={condition.en}>{say(condition)}</li>
            ))}
          </ul>
        </Section>
      )}
      {record.renewal && (
        <Section title={t('renewal')}>
          <p>{say(record.renewal)}</p>
        </Section>
      )}
      <Timeline steps={steps} />
      {waits.length > 0 && <Section title={t('waitsFor')}>{related(waits)}</Section>}
      {blocks.length > 0 && <Section title={t('holdsBack')}>{related(blocks)}</Section>}
      {record.drawings.length > 0 && (
        <Section title={t('drawings')}>
          <p>
            <bdi>{record.drawings.join(' · ')}</bdi>
          </p>
        </Section>
      )}
      <LinkedRecords refId={`authority/register/${record.id}`} />
      <Section title={t('source')}>
        {record.source ? (
          <p className="text-sm">
            <bdi>
              {[record.source.instrument, record.source.article, record.source.register]
                .filter(Boolean)
                .join(' · ')}
            </bdi>
          </p>
        ) : (
          <p className="text-sm">{t('noSource')}</p>
        )}
        <p className="text-sm text-text-muted">{t('sourceHint')}</p>
      </Section>
    </div>
  );
}
