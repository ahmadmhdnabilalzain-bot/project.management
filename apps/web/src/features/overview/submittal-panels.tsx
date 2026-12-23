import { SUBMITTAL_STATES, type SubmittalResponse, type SubmittalState } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { cx } from '../../components/ui/class-names';
import { useFormatters } from '../../i18n/use-formatters';
import { RECORD_PATH } from '../submittals/register-queue';
import { useHolder, useSubmittalTitle } from '../submittals/submittal-text';
import { waitingOf, type Waiting } from '../submittals/timing';
import { Panel, PANEL_LINK } from './panel';

export const REGISTER_PATH = '/projects/$projectId/document-control/submittals';
/** A list on the overview is a glance; the register has all of them. */
const SHOWN = 5;

export interface Timed {
  readonly row: SubmittalResponse;
  readonly wait: Waiting;
}

export function timed(
  rows: readonly SubmittalResponse[],
  now: Date,
  organisationId?: string | null,
): readonly Timed[] {
  return rows
    .flatMap((row) => {
      const wait = waitingOf(row, now, organisationId);
      return wait ? [{ row, wait }] : [];
    })
    .sort((a, b) => a.wait.since.localeCompare(b.wait.since));
}

/** Submittals as rows: what it is, who holds it, and how long. */
export function SubmittalRows({
  title,
  id,
  projectId,
  items,
  showHolder,
  allTo,
  emptyText,
}: {
  readonly title: string;
  readonly id?: string;
  readonly projectId: string;
  readonly items: readonly Timed[];
  /** Named when the rows are not all the caller's own. */
  readonly showHolder: boolean;
  readonly allTo: object;
  readonly emptyText: string;
}) {
  const { t } = useTranslation('overview');
  const format = useFormatters();
  const titleOf = useSubmittalTitle();
  const holder = useHolder();
  return (
    <Panel
      {...(id === undefined ? {} : { id })}
      title={title}
      aside={
        <Link to={REGISTER_PATH} params={{ projectId }} search={allTo} className={PANEL_LINK}>
          {t('openRegister')}
        </Link>
      }
    >
      {items.length === 0 ? (
        <p className="px-4 py-6 text-text-muted md:px-5">{emptyText}</p>
      ) : (
        <ul>
          {items.slice(0, SHOWN).map(({ row, wait }) => (
            <li
              key={row.id}
              className={cx(
                'flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-s-4 border-divider px-3 py-2.5 last:border-b-0 md:px-4',
                wait.lateDays > 0 ? 'border-s-critical' : 'border-s-transparent',
              )}
            >
              <div className="min-w-0 flex-1 basis-56">
                <Link
                  to={RECORD_PATH}
                  params={{ projectId, submittalId: row.id }}
                  className="inline-flex min-h-6 items-center font-medium text-text underline-offset-4 hover:text-accent-text hover:underline max-md:min-h-11 max-md:underline"
                >
                  <bdi>{titleOf(row)}</bdi>
                </Link>
                <p className="text-sm text-text-muted">
                  {row.ref && (
                    <>
                      <bdi>{row.ref}</bdi>
                      {' · '}
                    </>
                  )}
                  {showHolder && (
                    <>
                      <bdi>{holder(row)}</bdi>
                      {' · '}
                    </>
                  )}
                  {t('waitingDays', { count: wait.days })}
                </p>
              </div>
              {wait.lateDays > 0 ? (
                <Badge tone="danger">{t('lateBy', { count: wait.lateDays })}</Badge>
              ) : (
                wait.due && (
                  <span className="text-sm text-text-muted">
                    {t('dueOn', { date: format.date(new Date(wait.due)) })}
                  </span>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const BAR: Record<SubmittalState, string> = {
  draft: 'bg-grey-300',
  submitted: 'bg-info',
  in_review: 'bg-info',
  returned: 'bg-attention',
  rejected: 'bg-critical',
  approved: 'bg-positive',
  approved_with_comments: 'bg-positive',
  withdrawn: 'bg-grey-300',
};

/** How many stand in each state, each a way into the register. States with none are left out. */
export function StatesPanel({
  projectId,
  rows,
}: {
  readonly projectId: string;
  readonly rows: readonly SubmittalResponse[];
}) {
  const { t } = useTranslation(['overview', 'document-control']);
  const format = useFormatters();
  const counts = SUBMITTAL_STATES.map((state) => ({
    state,
    count: rows.filter((row) => row.state === state).length,
  })).filter(({ count }) => count > 0);
  if (counts.length === 0) return null;
  const most = Math.max(...counts.map(({ count }) => count));
  return (
    <Panel
      title={t('statesTitle')}
      aside={<span className="text-sm text-text-muted">{t('total', { count: rows.length })}</span>}
    >
      <ul className="py-1">
        {counts.map(({ state, count }) => (
          <li key={state}>
            <Link
              to={REGISTER_PATH}
              params={{ projectId }}
              search={{ view: 'all', state }}
              className="grid min-h-11 grid-cols-[minmax(0,1fr)_2rem] items-center gap-x-3 px-4 py-1.5 transition-colors duration-(--dur-fast) hover:bg-surface-2 md:px-5"
            >
              <span className="text-sm">{t(`document-control:submittals.state.${state}`)}</span>
              <span className="row-span-2 text-end font-medium tabular-nums">
                {format.number(count)}
              </span>
              <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                <span
                  className={cx('block h-full rounded-full', BAR[state])}
                  style={{ inlineSize: `${String((count / most) * 100)}%` }}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
