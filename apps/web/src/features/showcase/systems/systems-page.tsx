/** Every system: specified, submitted, result, state, next date and who acts. */
import type { BadgeTone } from '../../../components/ui/badge';
import { useMediaQuery } from '../../../components/ui/use-media-query';
import type { PageProps } from '../define-area';
import { Figures, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import type { RegisterColumn } from '../ui/register';
import type { Side } from '../party';
import { useViewer } from '../viewer';
import { useSystemsData, type SpecifiedSystem } from './data';
import {
  byWhatWaits,
  SIDE_ACTOR,
  standingOf,
  type Actor,
  type Standing,
  type State,
} from './model';
import { SystemPage } from './system-page';
import { SheetPage } from './sheet';
import { NARROW_QUERY, STATE_TONE, useWords } from './words';

interface Row {
  readonly system: SpecifiedSystem;
  readonly standing: Standing;
}

const STATES: readonly State[] = [
  'in_review',
  'with_developer',
  'revise',
  'rejected',
  'incomplete',
  'not_submitted',
  'approved_comments',
  'approved',
];
const ACTORS: readonly Actor[] = ['consultant', 'developer', 'contractor', 'none'];

/** `<system>` or `<system>/sheet` opens one system; nothing lists them all. */
export function SystemsPage({ recordId }: PageProps) {
  if (recordId === undefined) return <SystemRegister />;
  const [id = '', view] = recordId.split('/');
  return view === 'sheet' ? <SheetPage systemId={id} /> : <SystemPage systemId={id} />;
}

/** The four figures of a party: first what waits for it, then where the rest is. */
function SummaryFigures({ rows, side }: { readonly rows: readonly Row[]; readonly side: Side }) {
  const { t, number } = useWords();
  const total = number(rows.length);
  const tile = (label: string, matching: readonly Row[], tone: BadgeTone = 'warning') => {
    const late = matching.filter((row) => row.standing.lateDays > 0).length;
    return {
      label,
      value: number(matching.length),
      unit: t('figures.ofSystems', { total }),
      status: late
        ? { tone, label: t('figures.late', { number: number(late) }) }
        : { tone: 'neutral' as const, label: t('figures.none') },
    };
  };
  const waitsFor = (who: Actor) =>
    rows.filter((row) => row.standing.actor === who && row.standing.state !== 'not_submitted');
  const approved = rows.filter((row) =>
    ['approved', 'approved_comments'].includes(row.standing.state),
  );
  const notSubmitted = rows.filter((row) => row.standing.state === 'not_submitted');
  const contractor = () => tile(t('figures.withContractor'), waitsFor('contractor'));
  const mine = SIDE_ACTOR[side];
  const others: readonly Actor[] = (['consultant', 'developer', 'contractor'] as const).filter(
    (who) => who !== mine,
  );
  const otherLabel: Record<Actor, string> = {
    consultant: t('figures.withConsultant'),
    developer: t('figures.withDeveloper'),
    contractor: t('figures.withContractor'),
    none: '',
  };
  const tiles = mine
    ? [
        tile(t('figures.waitingYou'), waitsFor(mine), 'danger'),
        ...others.map((who) => tile(otherLabel[who], waitsFor(who))),
        tile(t('figures.notSubmitted'), notSubmitted),
      ]
    : [
        tile(t('figures.withConsultant'), waitsFor('consultant')),
        contractor(),
        tile(t('figures.approved'), approved),
        tile(t('figures.notSubmitted'), notSubmitted),
      ];
  return <Figures tiles={tiles.slice(0, 4)} />;
}

function SystemRegister() {
  const words = useWords();
  const { t, number, pick } = words;
  const viewer = useViewer();
  const { systems } = useSystemsData();
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const rows = systems
    .map((system) => ({ system, standing: standingOf(system) }))
    .sort(byWhatWaits(viewer?.side ?? 'other'));

  const columns: RegisterColumn<Row>[] = [
    {
      key: 'system',
      header: t('col.system'),
      sortBy: (row) => row.system.section,
      cell: ({ system }) => (
        <div className="min-w-36 [&_a]:whitespace-normal">
          <RecordLink to={`systems/systems/${system.id}`}>
            {pick(system.title, system.title_ar)}
          </RecordLink>
          <div className="text-xs text-text-muted">
            <bdi dir="ltr">{system.section}</bdi>
          </div>
          <div className="text-xs text-text-muted">
            {t('clauses', { number: number(system.requirements.length) })}
            {' · '}
            {t('makers', { number: number(system.vendor_list.makers.length) })}
          </div>
        </div>
      ),
    },
    {
      key: 'submitted',
      header: t('col.submitted'),
      cell: ({ standing }) =>
        standing.round ? (
          <div className="min-w-24">
            <bdi>{standing.round.revision.maker}</bdi>
            <div className="text-xs text-text-muted">
              <bdi dir="ltr">
                {standing.round.submission.number} rev {standing.round.revision.revision}
              </bdi>
            </div>
          </div>
        ) : (
          <span className="text-text-muted">{t('noSubmission')}</span>
        ),
    },
    {
      key: 'result',
      header: t('col.result'),
      sortBy: (row) =>
        (row.standing.comparison?.summary.deviates ?? 0) +
        (row.standing.comparison?.summary.missing ?? 0),
      cell: ({ standing }) => <ResultPills standing={standing} />,
    },
    {
      key: 'state',
      header: t('col.state'),
      cell: ({ standing }) => (
        <StatusPill tone={STATE_TONE[standing.state]}>{t(`state.${standing.state}`)}</StatusPill>
      ),
    },
    {
      key: 'next',
      header: t('col.actorAndDate'),
      sortBy: (row) => row.standing.dueDay ?? Number.MAX_SAFE_INTEGER,
      cell: ({ standing }) => (
        <div className="min-w-28">
          <div className="font-medium">{words.actor(standing.actor)}</div>
          {standing.dueDate !== undefined && standing.dueDay !== undefined && (
            <div
              className={
                standing.lateDays > 0 ? 'text-xs text-critical' : 'text-xs text-text-muted'
              }
            >
              {words.date(standing.dueDate)}, {words.distance(standing.dueDay)}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('systems')} description={t('systemsIntro')} />
      <SummaryFigures rows={rows} side={viewer?.side ?? 'other'} />
      <Register<Row>
        caption={t('systems')}
        rows={rows}
        getRowId={(row) => row.system.id}
        searchText={({ system, standing }) =>
          [
            system.section,
            system.title,
            system.title_ar,
            standing.round?.submission.number,
            standing.round?.revision.maker,
          ].join(' ')
        }
        filters={[
          {
            key: 'state',
            label: t('filter.state'),
            options: STATES.map((value) => ({ value, label: t(`state.${value}`) })),
            valueOf: (row) => row.standing.state,
          },
          {
            key: 'actor',
            label: t('filter.actor'),
            options: ACTORS.map((value) => ({ value, label: words.actor(value) })),
            valueOf: (row) => row.standing.actor,
          },
          {
            key: 'discipline',
            label: t('filter.discipline'),
            options: [...new Set(systems.map((s) => s.discipline))].map((value) => ({
              value,
              label: t(`discipline.${value}`),
            })),
            valueOf: (row) => row.system.discipline,
          },
        ]}
        columns={isNarrow ? stacked(columns) : columns}
      />
    </div>
  );
}

/** Three columns for five: what was submitted under the system, the state over who acts. */
function stacked(columns: readonly RegisterColumn<Row>[]): RegisterColumn<Row>[] {
  const under = (key: string, other: string, isFirst: boolean): RegisterColumn<Row>[] => {
    const own = columns.find((column) => column.key === key);
    const added = columns.find((column) => column.key === other);
    if (!own || !added) return [];
    return [
      {
        ...own,
        cell: (row) => (
          <div className="flex flex-col items-start gap-1">
            {isFirst ? added.cell(row) : own.cell(row)}
            {isFirst ? own.cell(row) : added.cell(row)}
          </div>
        ),
      },
    ];
  };
  return [
    ...under('system', 'submitted', false),
    ...columns.filter((column) => column.key === 'result'),
    ...under('next', 'state', true),
  ];
}

function ResultPills({ standing }: { readonly standing: Standing }) {
  const { t, number } = useWords();
  const summary = standing.comparison?.summary;
  if (!summary) return <span className="text-text-muted">-</span>;
  const open = (['deviates', 'missing', 'judge'] as const).filter((key) => summary[key] > 0);
  if (open.length === 0) return <StatusPill tone="success">{t('count.allMet')}</StatusPill>;
  return (
    <div className="flex flex-col items-start gap-1">
      {open.map((key) => (
        <StatusPill
          key={key}
          tone={key === 'deviates' ? 'danger' : key === 'missing' ? 'warning' : 'info'}
        >
          {t(`count.${key}`, { number: number(summary[key]) })}
        </StatusPill>
      ))}
    </div>
  );
}
