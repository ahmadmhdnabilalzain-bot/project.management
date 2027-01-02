import type { ProjectDetail } from '@pm/contracts';
import { ShowcaseMyTasks } from 'virtual:showcase';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Skeleton } from '../../components/ui';
import { ApiError } from '../../api/errors';
import { useFormatters } from '../../i18n/use-formatters';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { StageToMove } from '../project-stage/stage-section';
import { SUBMITTAL_PERMISSIONS } from '../submittals/permissions';
import { DRAWINGS_PATH, DrawingsPanel } from './drawings-panel';
import { Figures, type Figure } from './figures';
import { Hero, HeroWaits } from './hero';
import {
  useCompletionDate,
  useLatestDrawings,
  useProgressOverview,
  useWholeRegister,
} from './overview-queries';
import { useProjectStage } from '../../api/use-project-stage';
import { hasProgress, ProgressPanel, usePercent } from './progress-panel';
import { sideOf } from './side';
import { chosenTiles, EXHIBITS, useShowcaseFigures } from './tiles';
import {
  REGISTER_PATH,
  RETURNED,
  ReturnedRows,
  StatesPanel,
  SubmittalRows,
  timed,
} from './submittal-panels';

/** The last panel of a column takes what is left, so both columns end on one line. */
const COLUMN = 'flex min-w-0 flex-col gap-4 *:last:grow';
const IN_REVIEW = 'submitted,in_review';
const PARTS = {
  waiting: 'overview-waiting',
  late: 'overview-late',
  drawings: 'overview-drawings',
  progress: 'overview-progress',
  returned: 'overview-returned',
};
const DAY_MS = 86_400_000;
/** Today as the site's calendar has it. */
const today = (now: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(now);

/** The server saying "not yours": the part is left out, with no word about what it holds. */
const isHidden = (error: unknown) =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * The front page of a project, from what the API already answers this person. A part they may not
 * see is not asked for; a figure that is not known in full is left out, never shown as zero.
 */
export function ProjectOverview({
  project,
  intro,
}: {
  readonly project: ProjectDetail;
  /** The greeting and the name of the project, which stand before the page has its figures. */
  readonly intro: ReactNode;
}) {
  const { t } = useTranslation('overview');
  const format = useFormatters();
  const percent = usePercent();
  const user = useSignedInUser();
  const can = useCan();
  const isEnabled = useIsModuleEnabled();
  const projectId = project.projectId;

  const seesSubmittals = isEnabled('document-control') && can(SUBMITTAL_PERMISSIONS.view);
  const seesDrawings = isEnabled('document-control') && can('drawing:view');
  const seesProgress = isEnabled('progress') && can('progress:view');

  const waiting = useWholeRegister(user, projectId, {
    waitingOnMe: true,
    enabled: seesSubmittals,
  });
  const register = useWholeRegister(user, projectId, {
    waitingOnMe: false,
    enabled: seesSubmittals,
  });
  const drawings = useLatestDrawings(user, projectId, seesDrawings);
  const progress = useProgressOverview(user, projectId, seesProgress);
  const side = sideOf(project.partyType);
  const completion = useCompletionDate(user, projectId, can('contract:view'));
  const stage = useProjectStage(user, projectId, can('project_stage:view'));

  const now = new Date();
  const mine = timed(waiting.data?.rows ?? [], now, user.organisationId);
  const mineLate = mine.filter(({ wait }) => wait.lateDays > 0).length;
  // Late with somebody else: what is late on my side is already in my own list.
  const own = new Set(mine.map(({ row }) => row.id));
  const lateElsewhere = timed(register.data?.rows ?? [], now).filter(
    ({ row, wait }) => wait.lateDays > 0 && !own.has(row.id),
  );
  const back =
    side === 'contractor'
      ? (register.data?.rows ?? []).filter(
          (row) => RETURNED.includes(row.state) && row.ownerOrganisationId === user.organisationId,
        )
      : [];
  const showcase = useShowcaseFigures(project);
  const due = mine.filter(({ wait }) => wait.lateDays > 0 || (wait.due && wait.leftDays <= 7));
  const showsProgress = progress.data !== undefined && hasProgress(progress.data);
  const link = (path: string) => path.replace('$projectId', encodeURIComponent(projectId));

  const figures: Figure[] = [];
  if (waiting.data?.isComplete) {
    figures.push({
      id: 'waiting',
      label: t(`figure.waiting.${side}`),
      value: format.number(mine.length),
      note: mineLate > 0 ? t('figure.lateAmong', { count: mineLate }) : t('figure.noneLate'),
      isAlert: mineLate > 0,
      to: { path: link(REGISTER_PATH) },
    });
  }
  if (register.data?.isComplete) {
    const inReview = register.data.rows.filter((row) => IN_REVIEW.split(',').includes(row.state));
    figures.push({
      id: 'review',
      label: t('figure.inReview'),
      value: format.number(inReview.length),
      note: t('figure.ofAll', { count: register.data.rows.length }),
      to: { path: link(REGISTER_PATH), search: { view: 'all', state: IN_REVIEW } },
    });
    if (lateElsewhere.length > 0) {
      figures.push({
        id: 'late',
        label: t('figure.lateElsewhere'),
        value: format.number(lateElsewhere.length),
        note: t('figure.longest', {
          count: Math.max(...lateElsewhere.map(({ wait }) => wait.lateDays)),
        }),
        isAlert: true,
        to: { anchor: PARTS.late },
      });
    }
  }
  if (register.data?.isComplete && back.length > 0) {
    figures.push({
      id: 'returned',
      label: t('figure.returned'),
      value: format.number(back.length),
      note: t('figure.returnedNote'),
      to: { anchor: PARTS.returned },
    });
  }
  if (side === 'contractor' && waiting.data?.isComplete && due.length > 0) {
    figures.push({
      id: 'due',
      label: t('figure.due'),
      value: format.number(due.length),
      note: mineLate > 0 ? t('figure.lateAmong', { count: mineLate }) : t('figure.noneLate'),
      isAlert: mineLate > 0,
      to: { path: link(REGISTER_PATH) },
    });
  }
  figures.push(...showcase);
  if (side === 'developer' && completion.data && showsProgress) {
    const left = Math.round((Date.parse(completion.data) - Date.parse(today(now))) / DAY_MS);
    figures.push({
      id: 'handover',
      label: t(left < 0 ? 'figure.pastCompletion' : 'figure.toCompletion'),
      value: format.number(Math.abs(left)),
      note: format.date(new Date(`${completion.data}T00:00:00.000Z`)),
      isAlert: left < 0,
      to: { anchor: PARTS.progress },
    });
  }
  if (drawings.data?.page.nextCursor === null) {
    const [latest] = drawings.data.data;
    figures.push({
      id: 'drawings',
      label: t('figure.drawings'),
      value: format.number(drawings.data.data.length),
      ...(latest
        ? { note: t('figure.updated', { date: format.date(new Date(latest.updatedAt)) }) }
        : {}),
      to: { path: link(DRAWINGS_PATH) },
    });
  }
  const certified = progress.data?.certifiedBp;
  if (certified !== undefined && certified !== null) {
    const planned = progress.data?.plannedBp ?? null;
    const behind = planned === null ? 0 : planned - certified;
    const note =
      planned === null
        ? undefined
        : behind > 0
          ? t('figure.plannedBehind', {
              planned: percent(planned),
              value: format.number(behind / 100),
            })
          : t('figure.planned', { value: percent(planned) });
    figures.push({
      id: 'progress',
      label: t('figure.progress'),
      value: percent(certified),
      ...(note === undefined ? {} : { note }),
      to: { anchor: PARTS.progress },
    });
  }

  const failed = [waiting, register, drawings, progress].filter(
    (query) => query.error && !isHidden(query.error),
  );
  const isLoading =
    (seesSubmittals && (waiting.isPending || register.isPending)) ||
    (seesDrawings && drawings.isPending) ||
    (seesProgress && progress.isPending);

  const tiles = chosenTiles(side, figures);
  const latePanel = lateElsewhere.length > 0 && (
    <SubmittalRows
      key="late"
      id={PARTS.late}
      title={t(`lateTitle.${side}`)}
      projectId={projectId}
      items={lateElsewhere}
      showHolder
      allTo={{ view: 'all', state: IN_REVIEW }}
      emptyText=""
    />
  );
  const main = [
    back.length > 0 && (
      <ReturnedRows key="returned" id={PARTS.returned} projectId={projectId} rows={back} />
    ),
    waiting.data && (
      <SubmittalRows
        key="waiting"
        id={PARTS.waiting}
        title={t(`waitingTitle.${side}`)}
        projectId={projectId}
        items={mine}
        showHolder={false}
        allTo={{}}
        emptyText={t('hero.none')}
      />
    ),
    side !== 'contractor' && latePanel,
    progress.data && showsProgress && (
      <ProgressPanel key="progress" id={PARTS.progress} overview={progress.data} />
    ),
  ].filter(Boolean);
  const aside = [
    drawings.data && (
      <DrawingsPanel
        key="drawings"
        id={PARTS.drawings}
        projectId={projectId}
        drawings={drawings.data.data}
      />
    ),
    side === 'contractor'
      ? latePanel
      : register.data?.isComplete &&
        register.data.rows.length > 0 && (
          <StatesPanel key="states" projectId={projectId} rows={register.data.rows} />
        ),
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-8">
      <Hero intro={intro} stage={stage.data?.stage}>
        {(back.length > 0 || waiting.data) && (
          <HeroWaits
            count={back.length > 0 ? back.length : mine.length}
            isReturned={back.length > 0}
            late={mineLate}
            to={link(REGISTER_PATH)}
          />
        )}
      </Hero>
      {can('project_stage:admin') && <StageToMove projectId={projectId} />}
      <Figures label={t('figures')} figures={tiles} exhibits={EXHIBITS[side]} />
      <ShowcaseMyTasks />
      {failed.map((query) => (
        <ErrorState
          key={query.errorUpdatedAt}
          title={t('errorTitle')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ))}
      {isLoading && (
        <div role="status">
          <span className="sr-only">{t('loading')}</span>
          <Skeleton />
        </div>
      )}
      {(main.length > 0 || aside.length > 0) && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {main.length > 0 && <div className={COLUMN}>{main}</div>}
          {aside.length > 0 && <div className={COLUMN}>{aside}</div>}
        </div>
      )}
    </div>
  );
}
