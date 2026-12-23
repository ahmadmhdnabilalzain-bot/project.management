/** What the client is asked to decide, with the options, the date and the effect of being late. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import { useDecisions } from './data';
import { communicationStrings } from './locales';
import { seesDecision } from './model';

type Decision = ReturnType<typeof useDecisions>[number];
type DecisionState = 'open' | 'late' | 'decided' | 'other';

const TONE = { open: 'info', late: 'danger', decided: 'success', other: 'neutral' } as const;
const STATES: readonly DecisionState[] = ['late', 'open', 'decided', 'other'];

const isSettled = (d: { status: string }) => d.status === 'decided' || d.status === 'withdrawn';

function stateOf(decision: Decision): DecisionState {
  if (decision.status === 'decided') return 'decided';
  if (decision.status !== 'open') return 'other';
  return decision.due_day < 0 ? 'late' : 'open';
}

function Pill({ decision }: { readonly decision: Decision }) {
  const { t } = useWords();
  const state = stateOf(decision);
  return <StatusPill tone={TONE[state]}>{t(`decisionState.${state}`)}</StatusPill>;
}

/** A sample of the colour or finish, drawn by us. */
function Swatch({ colour }: { readonly colour: string }) {
  return (
    <svg
      viewBox="0 0 120 60"
      aria-hidden="true"
      className="w-full rounded-control border border-card-line"
    >
      <rect width="120" height="60" fill={colour} />
      <path d="M0 45 120 25M0 58 120 38" className="stroke-on-accent" strokeOpacity="0.25" />
    </svg>
  );
}

function DecisionRecord({ decision }: { readonly decision: Decision }) {
  const { t, day, company, person, pick } = useWords();
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${decision.ref} · ${pick(decision.title, decision.title_ar)}`}
        subtitle={<Pill decision={decision} />}
        breadcrumbs={[{ label: t('decisions') }, { label: decision.ref }]}
      />
      <Facts
        facts={[
          { label: t('askedOf'), value: company(decision.addressed_company) },
          { label: t('affects'), value: company(decision.affected_company) },
          { label: t('kind'), value: t(`category.${decision.category}`) },
          { label: t('raised'), value: day(decision.raised_day) },
          { label: t('due'), value: day(decision.due_day) },
          {
            label: t('decidedBy'),
            value:
              decision.decided_day === null
                ? '—'
                : `${person(decision.decided_by)} · ${day(decision.decided_day)}`,
          },
        ]}
      />
      <ul className="grid gap-3 sm:grid-cols-3">
        {decision.options.map((option) => (
          <li key={option.option_no}>
            <Card>
              <div className="flex flex-col gap-2">
                {option.swatch && <Swatch colour={option.swatch} />}
                <span className="font-medium">{pick(option.label, option.label_ar)}</span>
                <span className="flex flex-wrap gap-2">
                  {option.recommended && <StatusPill tone="info">{t('recommended')}</StatusPill>}
                  {decision.selected_option === option.option_no && (
                    <StatusPill tone="success">{t('chosen')}</StatusPill>
                  )}
                </span>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <Card title={t('ifLate')}>
        <p>{pick(decision.late_effect_text, decision.late_effect_text_ar)}</p>
      </Card>
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const { t, day, company, pick } = useWords();
  const viewer = useViewer();
  const all = useDecisions();
  const rows = viewer ? all.filter((d) => seesDecision(viewer, d)) : [];
  const record = rows.find((d) => d.id === recordId);
  if (record) return <DecisionRecord decision={record} />;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('decisions')} />
      <Register
        caption={t('decisions')}
        // What waits comes first, soonest due first; what is settled follows, newest first.
        rows={rows.toSorted(
          (a, b) =>
            Number(isSettled(a)) - Number(isSettled(b)) ||
            (isSettled(a)
              ? (b.decided_day ?? b.due_day) - (a.decided_day ?? a.due_day)
              : a.due_day - b.due_day),
        )}
        getRowId={(d) => d.id}
        searchText={(d) => `${d.ref} ${d.title} ${d.title_ar ?? ''}`}
        filters={[
          {
            key: 'state',
            label: t('status'),
            options: STATES.map((s) => ({ value: s, label: t(`decisionState.${s}`) })),
            valueOf: stateOf,
          },
        ]}
        columns={[
          {
            key: 'ref',
            header: t('number'),
            cell: (d) => <RecordLink to={`communication/decisions/${d.id}`}>{d.ref}</RecordLink>,
            sortBy: (d) => d.ref,
          },
          { key: 'title', header: t('subject'), cell: (d) => pick(d.title, d.title_ar) },
          { key: 'to', header: t('askedOf'), cell: (d) => company(d.addressed_company) },
          { key: 'due', header: t('due'), cell: (d) => day(d.due_day), sortBy: (d) => d.due_day },
          { key: 'state', header: t('status'), cell: (d) => <Pill decision={d} /> },
        ]}
      />
    </div>
  );
}

export const DecisionsPage = withNamespace('showcase-communication', communicationStrings, Page);
