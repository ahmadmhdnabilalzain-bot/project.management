/** The inspection calendar and list, and one inspection with its checklist and remarks. */
import { useTranslation } from 'react-i18next';
import type { PageProps } from '../define-area';
import { Facts, LinkedRecords, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { Calendar } from './calendar';
import { CATEGORIES, type Inspection } from './model';
import { Section } from './parts';
import { needsReinspection } from './rules';
import { Sketch } from './sketches';
import { RESULT_TONES, useAuthority } from './use-authority';

const CHECK_TONES = { ok: 'success', fail: 'danger', pending: 'neutral' } as const;
const RESULTS = ['planned', 'passed', 'failed'] as const;

export function InspectionsPage({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-authority');
  const data = useAuthority();
  const record = data.inspections.find((each) => each.id === recordId);
  if (record) return <Detail record={record} />;
  const { title, day, authority } = data;
  const inspections = [...data.inspections].sort((a, b) => a.scheduled_day - b.scheduled_day);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('inspections')} />
      <Calendar inspections={inspections} />
      <Register
        caption={t('inspections')}
        rows={inspections}
        getRowId={(each) => each.id}
        searchText={(each) => `${each.title} ${each.title_ar} ${authority(each.authority)}`}
        filters={[
          {
            key: 'result',
            label: t('resultLabel'),
            options: RESULTS.map((value) => ({ value, label: t(`result.${value}`) })),
            valueOf: (each) => each.result,
          },
          {
            key: 'subject',
            label: t('subject'),
            options: CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) })),
            valueOf: (each) => each.discipline,
          },
        ]}
        columns={[
          {
            key: 'title',
            header: t('inspection'),
            cell: (each) => (
              <RecordLink to={`authority/inspections/${each.id}`}>{title(each)}</RecordLink>
            ),
            sortBy: title,
          },
          {
            key: 'date',
            header: t('date'),
            cell: (each) => day(each.scheduled_date),
            sortBy: (each) => each.scheduled_day,
          },
          { key: 'authority', header: t('authority'), cell: (each) => authority(each.authority) },
          {
            key: 'result',
            header: t('resultLabel'),
            cell: (each) => (
              <StatusPill tone={RESULT_TONES[each.result]}>{t(`result.${each.result}`)}</StatusPill>
            ),
          },
          {
            key: 'certificate',
            header: t('certificate'),
            cell: (each) => <bdi>{each.certificate ?? '—'}</bdi>,
          },
        ]}
      />
    </div>
  );
}

function Detail({ record }: { readonly record: Inspection }) {
  const { t } = useTranslation('showcase-authority');
  const { inspections, say, title, day, authority, company } = useAuthority();
  const before = inspections.find((each) => each.id === record.reinspection_of);
  const after = inspections.find((each) => each.reinspection_of === record.id);
  const other = before ?? after;
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={title(record)}
        subtitle={
          <span className="self-start">
            <StatusPill tone={RESULT_TONES[record.result]}>
              {t(`result.${record.result}`)}
            </StatusPill>
          </span>
        }
      />
      <Facts
        facts={[
          { label: t('date'), value: day(record.scheduled_date) },
          { label: t('authority'), value: authority(record.authority) },
          { label: t('subject'), value: t(`category.${record.discipline}`) },
          { label: t('certificate'), value: <bdi>{record.certificate ?? '—'}</bdi> },
          ...(other
            ? [
                {
                  label: before ? t('secondVisitOf') : t('secondVisit'),
                  value: (
                    <RecordLink to={`authority/inspections/${other.id}`}>{title(other)}</RecordLink>
                  ),
                },
              ]
            : []),
        ]}
      />
      {needsReinspection(record, inspections) && (
        <p className="text-critical">{t('notYetPassed')}</p>
      )}
      <Section title={t('attendees')}>
        <ul className="flex flex-col gap-1">
          {record.attendees.map((attendee) => (
            <li key={`${attendee.role}-${attendee.company ?? ''}`}>
              {t(`role.${attendee.role}`)}
              <span className="text-text-muted">
                {' · '}
                {attendee.company ? company(attendee.company) : authority(record.authority)}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t('checklist')}>
        <ul className="flex flex-col divide-y divide-divider">
          {record.checklist.map((item) => (
            <li key={item.en} className="flex items-center justify-between gap-3 py-2">
              <span>{say(item)}</span>
              <StatusPill tone={CHECK_TONES[item.result]}>{t(`check.${item.result}`)}</StatusPill>
            </li>
          ))}
        </ul>
      </Section>
      {record.remarks.length > 0 && (
        <Section title={t('remarks')}>
          <ul className="flex flex-col gap-2">
            {record.remarks.map((remark) => (
              <li key={remark.en}>
                <p>{say(remark)}</p>
                <p className="text-sm text-text-muted">
                  {t('ownerDue', { owner: company(remark.owner), due: day(remark.due_date) })}
                  {' · '}
                  {t(`remarkState.${remark.status}`)}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {record.follow_up && (
        <Section title={t(`followUp.${record.follow_up.kind}`)}>
          <p>{say(record.follow_up)}</p>
        </Section>
      )}
      {record.sketches.length > 0 && (
        <Section title={t('sketches')}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {record.sketches.map((name) => (
              <Sketch key={name} name={name} caption={t(`sketch.${name}`)} />
            ))}
          </div>
        </Section>
      )}
      <LinkedRecords refId={`authority/inspections/${record.id}`} />
      <p className="text-sm text-text-muted">{t('notConfirmed')}</p>
    </div>
  );
}
