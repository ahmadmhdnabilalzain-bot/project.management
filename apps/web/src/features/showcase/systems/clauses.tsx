/** What was specified beside what is offered, clause by clause; or what is asked, when nothing is. */
import {
  byAttention,
  compareOffer,
  compareRevisions,
  type ClauseChange,
  type ClauseResult,
} from '@pm/spec-compare';
import { Link } from '@tanstack/react-router';
import { buttonStyles } from '../../../components/ui/button';
import { DataTable } from '../../../components/ui/data-table';
import { EmptyState } from '../../../components/ui/empty-state';
import { Select } from '../../../components/ui/select';
import { useMediaQuery } from '../../../components/ui/use-media-query';
import { useProjectId } from '../../../shell/use-project-id';
import { Figures, StatusPill } from '../ui';
import { showcaseHref } from '../ui/record-link';
import { useUrlState } from '../ui/url-state';
import { specificationOf, type SpecifiedSystem } from './data';
import { comparisonOf, earlierOf, type Round } from './model';
import { NARROW_QUERY, useWords, VERDICT_TONE } from './words';

const SHOWN = ['all', 'attention', 'deviates', 'missing', 'judge', 'met'] as const;
type Shown = (typeof SHOWN)[number];

const isShown = (shown: Shown, result: ClauseResult): boolean => {
  if (shown === 'all') return true;
  if (shown === 'attention') return !['complies', 'better'].includes(result.verdict);
  if (shown === 'met') return ['complies', 'better'].includes(result.verdict);
  return result.verdict === shown;
};

interface ClauseRow {
  readonly result: ClauseResult;
  readonly change: ClauseChange | undefined;
  readonly comment: { readonly label: string; readonly text: string } | undefined;
  readonly page: number | undefined;
}

export function Compared({
  system,
  rounds,
  index,
}: {
  readonly system: SpecifiedSystem;
  readonly rounds: readonly Round[];
  readonly index: number;
}) {
  const words = useWords();
  const { t, number, pick } = words;
  const projectId = useProjectId() ?? '';
  const [url, change] = useUrlState();
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const round = rounds[index];
  const earlier = earlierOf(rounds, index);
  // A submission of another product stands before this one: say so, and compare nothing with it.
  const otherProduct = earlier ? undefined : rounds[index - 1]?.submission.number;
  if (!round) return null;
  const comparison = comparisonOf(system, round.revision);
  const changes = earlier
    ? compareRevisions(comparisonOf(system, earlier.revision), comparison)
    : [];
  const shown: Shown = SHOWN.find((value) => value === url['show']) ?? 'all';
  // What needs attention first; what is met stays in the order of the specification.
  const isMet = (result: ClauseResult) => isShown('met', result);
  const ordered = [
    ...byAttention(comparison.clauses.filter((result) => !isMet(result))),
    ...comparison.clauses.filter(isMet),
  ];
  const commentOn = (clause: string) => {
    for (const { revision, submission } of rounds.slice(0, index + 1).reverse()) {
      if (submission.number !== round.submission.number) continue;
      const found = revision.comments.find((c) => c.clause === clause);
      if (found) {
        const text = pick(found.en, found.ar);
        const isThisRound = revision === round.revision;
        return {
          text,
          label: isThisRound ? t('comment') : t('commentOn', { revision: revision.revision }),
        };
      }
    }
    return undefined;
  };
  const rows: ClauseRow[] = ordered
    .filter((result) => isShown(shown, result))
    .map((result) => {
      const clause = result.requirement.clause;
      return {
        result,
        change: changes.find((c) => c.clause === clause),
        comment: commentOn(clause),
        page: result.offered?.page,
      };
    });
  const { summary } = comparison;
  const tile = (label: string, value: number) => ({
    label,
    value: number(value),
    unit: t('figure.of', { total: number(summary.total) }),
  });

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-medium">{t('comparison')}</h2>
        <Link
          to={showcaseHref(projectId, `systems/systems/${system.id}/sheet`)}
          className={buttonStyles('secondary', 'sm')}
        >
          {t('sheet.open')}
        </Link>
      </div>
      {otherProduct !== undefined && (
        <p className="text-sm text-text-muted">{t('anotherProduct', { number: otherProduct })}</p>
      )}
      <Figures
        tiles={[
          tile(t('figure.deviates'), summary.deviates),
          tile(t('figure.missing'), summary.missing),
          tile(t('figure.judge'), summary.judge),
          tile(t('figure.met'), summary.complies + summary.better),
        ]}
      />
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label={t('round')}
          value={round.key}
          onChange={(event) => {
            change({ round: event.target.value });
          }}
          className="w-full sm:w-md"
          options={rounds
            .map((r) => ({
              value: r.key,
              label: t('roundName', {
                number: r.submission.number,
                revision: r.revision.revision,
                date: words.date(r.revision.submitted_date),
              }),
            }))
            .reverse()}
        />
        <Select
          label={t('show')}
          value={shown}
          onChange={(event) => {
            change({ show: event.target.value === 'all' ? '' : event.target.value });
          }}
          className="w-full sm:w-56"
          options={SHOWN.map((value) => ({
            value,
            label: `${t(`showOption.${value}`)} (${number(
              comparison.clauses.filter((r) => isShown(value, r)).length,
            )})`,
          }))}
        />
      </div>
      <div className="[&_td]:align-top">
        <DataTable<ClauseRow>
          caption={t('comparison')}
          isCaptionHidden
          rows={rows}
          getRowId={(row) => row.result.requirement.clause}
          emptyState={<EmptyState title={t('about.none')} headingLevel={3} />}
          columns={[
            {
              key: 'clause',
              header: t('col.clause'),
              cell: ({ result, comment }) => (
                <div className="flex min-w-44 flex-col gap-1">
                  <div>
                    <span className="me-2 text-text-muted tabular-nums">
                      {result.requirement.clause}
                    </span>
                    {pick(result.requirement.text.en, result.requirement.text.ar)}
                    {!result.requirement.mandatory && (
                      <span className="ms-2 text-xs text-text-muted">({t('optional')})</span>
                    )}
                  </div>
                  {comment !== undefined && (
                    <p className="rounded-control border border-attention-line bg-attention-tint px-2 py-1 text-text">
                      <span className="font-medium">{comment.label}: </span>
                      {comment.text}
                    </p>
                  )}
                </div>
              ),
            },
            {
              key: 'asked',
              header: t('col.asked'),
              cell: ({ result }) => (
                <div className="min-w-24">{words.required(result.requirement)}</div>
              ),
            },
            {
              key: 'offered',
              header: t('col.offeredResult'),
              cell: ({ result, page, change: moved }) => (
                <div className="flex min-w-32 flex-col items-start gap-1">
                  <StatusPill tone={VERDICT_TONE[result.verdict]}>
                    {t(`verdict.${result.verdict}`)}
                  </StatusPill>
                  <span
                    className={result.verdict === 'missing' ? 'text-text-muted' : 'font-medium'}
                  >
                    {words.offered(result.offered)}
                  </span>
                  {page !== undefined && (
                    <span className="text-xs text-text-muted">
                      {t('offer.page', { page: number(page) })}
                    </span>
                  )}
                  {earlier && isNarrow && <SinceEarlier change={moved} />}
                </div>
              ),
            },
            ...(earlier && !isNarrow
              ? [
                  {
                    key: 'earlier',
                    header: t('col.earlier'),
                    cell: ({ change: moved }: ClauseRow) => (
                      <SinceEarlier change={moved} isStated />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </section>
  );
}

const CHANGE_TONE = {
  resolved: 'success',
  answered: 'info',
  changed: 'neutral',
  new_problem: 'danger',
  still_open: 'danger',
} as const;

/** What became of a clause since the earlier revision. "No change" only where it has a column. */
function SinceEarlier({
  change: moved,
  isStated = false,
}: {
  readonly change: ClauseChange | undefined;
  readonly isStated?: boolean;
}) {
  const words = useWords();
  const { t } = words;
  if (!moved || moved.change === 'unchanged') {
    return isStated ? (
      <span className="text-xs text-text-muted">{t('change.unchanged')}</span>
    ) : null;
  }
  return (
    <div className="flex min-w-32 flex-col items-start gap-1">
      <StatusPill tone={CHANGE_TONE[moved.change]}>{t(`change.${moved.change}`)}</StatusPill>
      {moved.before && (
        <span className="text-xs text-text-muted">
          {t('was', { value: words.offered(moved.before.offered) })}
        </span>
      )}
    </div>
  );
}

/** A system nobody has submitted yet still shows what the design asks of it. */
export function Requirements({ system }: { readonly system: SpecifiedSystem }) {
  const words = useWords();
  const { t, pick } = words;
  const comparison = compareOffer(specificationOf(system), { values: {} });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t('col.asked')}</h2>
      <div className="[&_td]:align-top">
        <DataTable<ClauseResult>
          caption={t('col.asked')}
          isCaptionHidden
          rows={comparison.clauses}
          getRowId={(row) => row.requirement.clause}
          columns={[
            {
              key: 'clause',
              header: t('col.clause'),
              cell: ({ requirement }) => (
                <>
                  <span className="me-2 text-text-muted tabular-nums">{requirement.clause}</span>
                  {pick(requirement.text.en, requirement.text.ar)}
                  {!requirement.mandatory && (
                    <span className="ms-2 text-xs text-text-muted">({t('optional')})</span>
                  )}
                </>
              ),
            },
            {
              key: 'asked',
              header: t('col.asked'),
              cell: ({ requirement }) => words.required(requirement),
            },
          ]}
        />
      </div>
    </section>
  );
}
