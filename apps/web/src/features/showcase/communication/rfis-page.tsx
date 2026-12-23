/** Requests for information: what was asked, where, the answer and how long it waited. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill, Timeline } from '../ui';
import { useWords } from './common';
import { useRecords } from './data';
import { communicationStrings } from './locales';
import { daysWaited, rfiState, type RfiState } from './model';

const TONE = { open: 'info', overdue: 'danger', answered: 'warning', closed: 'success' } as const;
const STATES: readonly RfiState[] = ['overdue', 'open', 'answered', 'closed'];

type Rfi = ReturnType<typeof useRecords>['rfis'][number];

function useEffectWord() {
  const { t } = useWords();
  return (r: Rfi): string =>
    r.time_impact && r.cost_impact
      ? t('effect.both')
      : r.time_impact
        ? t('effect.time')
        : r.cost_impact
          ? t('effect.cost')
          : t('effect.none');
}

function RfiRecord({ rfi }: { readonly rfi: Rfi }) {
  const { t, day, person, company, pick } = useWords();
  const effect = useEffectWord();
  const drawing = useRecords().documents.find((d) => d.id === rfi.drawing);
  const state = rfiState(rfi);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${rfi.number} · ${pick(rfi.subject, rfi.subject_ar)}`}
        subtitle={<StatusPill tone={TONE[state]}>{t(`rfi.${state}`)}</StatusPill>}
        breadcrumbs={[{ label: t('rfis') }, { label: rfi.number }]}
      />
      <Facts
        facts={[
          { label: t('raisedBy'), value: person(rfi.raised_by) },
          { label: t('askedOf'), value: company(rfi.addressed_company) },
          { label: t('discipline'), value: t(`disc.${rfi.discipline}`) },
          { label: t('place'), value: pick(rfi.place, rfi.place_ar) },
          {
            label: t('drawing'),
            value: drawing ? `${drawing.number} · ${t('revision')} ${drawing.revision}` : '—',
          },
          { label: t('effectLabel'), value: effect(rfi) },
          { label: t('waited'), value: t('days', { count: daysWaited(rfi) }) },
          { label: t('criticalPath'), value: rfi.critical_path ? t('yes') : t('no') },
        ]}
      />
      <Card title={t('question')}>
        <p>{pick(rfi.question, rfi.question_ar)}</p>
      </Card>
      <Card title={t('answer')}>
        <p>{rfi.answer ? pick(rfi.answer, rfi.answer_ar) : t('noAnswer')}</p>
      </Card>
      <Timeline
        steps={[
          { id: 'raised', at: rfi.raised_day, title: t('raised') },
          { id: 'due', at: rfi.response_due_day, title: t('answerDue') },
          ...(rfi.answered_day === null
            ? []
            : [{ id: 'answered', at: rfi.answered_day, title: t('answered') }]),
        ]
          .toSorted((a, b) => a.at - b.at)
          .map(({ id, at, title }) => ({ id, when: day(at), title }))}
      />
    </div>
  );
}

function RfiList() {
  const { t, day, company, pick, format } = useWords();
  const effect = useEffectWord();
  const { rfis } = useRecords();
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('rfis')} />
      <Register
        caption={t('rfis')}
        rows={[...rfis].sort((a, b) => b.raised_day - a.raised_day)}
        getRowId={(r) => r.id}
        searchText={(r) => `${r.number} ${r.subject} ${r.subject_ar} ${r.place}`}
        filters={[
          {
            key: 'state',
            label: t('status'),
            options: STATES.map((s) => ({ value: s, label: t(`rfi.${s}`) })),
            valueOf: rfiState,
          },
          {
            key: 'discipline',
            label: t('discipline'),
            options: [...new Set(rfis.map((r) => r.discipline))].map((d) => ({
              value: d,
              label: t(`disc.${d}`),
            })),
            valueOf: (r) => r.discipline,
          },
        ]}
        columns={[
          {
            key: 'number',
            header: t('number'),
            cell: (r) => <RecordLink to={`communication/rfis/${r.id}`}>{r.number}</RecordLink>,
            sortBy: (r) => r.number,
          },
          { key: 'subject', header: t('subject'), cell: (r) => pick(r.subject, r.subject_ar) },
          { key: 'to', header: t('askedOf'), cell: (r) => company(r.addressed_company) },
          {
            key: 'due',
            header: t('answerDue'),
            cell: (r) => day(r.response_due_day),
            sortBy: (r) => r.response_due_day,
          },
          {
            key: 'waited',
            header: t('waited'),
            align: 'end',
            cell: (r) => format.number(daysWaited(r)),
            sortBy: daysWaited,
          },
          { key: 'effect', header: t('effectLabel'), cell: effect },
          {
            key: 'state',
            header: t('status'),
            cell: (r) => (
              <StatusPill tone={TONE[rfiState(r)]}>{t(`rfi.${rfiState(r)}`)}</StatusPill>
            ),
          },
        ]}
      />
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const rfi = useRecords().rfis.find((r) => r.id === recordId);
  return rfi ? <RfiRecord rfi={rfi} /> : <RfiList />;
}

export const RfisPage = withNamespace('showcase-communication', communicationStrings, Page);
