import type { BlockerDetail, BlockerDirectory, BlockerStep } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { RecordDiscussionPanel } from '../chat/record-discussion-panel';
import { ActionDialog } from './action-dialog';
import { FilesCard } from './files-card';
import { History } from './history';
import { daysSince, isLate, useNames, yourMove } from './names';
import { EDIT_PATH, REGISTER_PATH } from './paths';
import { PromiseBadge } from './promise-badge';
import { useBlocker, useDirectory } from './queries';
import { StatusBadge } from './status-badge';

/** One blocker: who holds up whom, since when, until when, and what happened to it. */
export function RecordPage() {
  const { t } = useTranslation('blockers');
  const projectId = useProjectId() ?? '';
  const { blockerId = '' }: { blockerId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const record = useBlocker(user, projectId, blockerId);
  const directory = useDirectory(user, projectId);
  const blocker = record.data;
  const known = withCompaniesOf(directory.data, blocker);
  const names = useNames(known);
  useDocumentTitle(blocker ? `${blocker.ref} ${names.title(blocker)}` : t('title'));

  if (record.error && !blocker) {
    return (
      <ErrorState
        title={t('record.errorTitle')}
        error={record.error}
        onRetry={() => void record.refetch()}
      />
    );
  }
  if (!blocker || directory.isPending) return <Skeleton />;

  return (
    <>
      <PageHeader
        title={names.title(blocker)}
        breadcrumbs={[
          { label: t('record.back'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: blocker.ref },
        ]}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <bdi className="font-medium">{blocker.ref}</bdi>
            <StatusBadge status={blocker.status} />
            {isLate(blocker) && <Badge tone="danger">{t('register.late')}</Badge>}
          </span>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Standing blocker={blocker} directory={known} organisationId={user.organisationId} />
          <Actions projectId={projectId} blocker={blocker} directory={known} />
          <Details projectId={projectId} blocker={blocker} directory={known} />
          <FilesCard projectId={projectId} blocker={blocker} directory={known} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('record.history')}>
            <History blocker={blocker} directory={known} />
          </Card>
          <RecordDiscussionPanel
            scope={user}
            userId={user.userId}
            projectId={projectId}
            recordType="blocker"
            recordId={blocker.id}
          />
        </div>
      </div>
    </>
  );
}

/** The blocker names companies the caller could not otherwise look up, such as an earlier holder. */
function withCompaniesOf(
  directory: BlockerDirectory | undefined,
  blocker: BlockerDetail | undefined,
): BlockerDirectory | undefined {
  if (!directory || !blocker) return directory;
  const listed = new Set(directory.companies.map((company) => company.organisationId));
  const others = blocker.companies
    .filter((company) => !listed.has(company.organisationId))
    .map((company) => ({ ...company, canBeNamed: false }));
  return { ...directory, companies: [...directory.companies, ...others] };
}

interface Shown {
  readonly blocker: BlockerDetail;
  readonly directory: BlockerDirectory | undefined;
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-text-faint">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The first thing to read: the two companies and the three dates. */
function Standing({
  blocker,
  directory,
  organisationId,
}: Shown & { readonly organisationId: string | null }) {
  const { t } = useTranslation('blockers');
  const format = useFormatters();
  const names = useNames(directory);
  const date = (value: string) => format.date(new Date(value));
  const move = yourMove(blocker, organisationId);
  const days = daysSince(blocker.createdAt);
  return (
    <section
      aria-label={t('register.column.who')}
      className={move ? 'border-s-4 border-now ps-4' : undefined}
    >
      {move && <p className="font-medium text-now-text">{t(`yourMove.${move}`)}</p>}
      <p className="text-xl">
        <bdi>
          {t('register.who', {
            blocking: names.company(blocker.blockingOrgId),
            blocked: names.company(blocker.blockedOrgId),
          })}
        </bdi>
      </p>
      {blocker.proxyOrgId !== null && (
        <p className="text-sm text-text-muted">
          <bdi>{t('record.proxy', { company: names.company(blocker.proxyOrgId) })}</bdi>
        </p>
      )}
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        <Fact label={t('record.since')}>
          {date(blocker.createdAt)}
          <span className="block text-sm text-text-muted">
            {days === 0 ? t('register.today') : t('register.days', { count: days })}
          </span>
        </Fact>
        <Fact label={t('record.needed')}>{date(blocker.neededBy)}</Fact>
        <Fact label={t('record.promised')}>
          {blocker.expectedClearDate === null ? (
            <span className="text-text-muted">{t('register.noPromise')}</span>
          ) : (
            <span className="flex flex-wrap items-center gap-x-2">
              {date(blocker.expectedClearDate)}
              <PromiseBadge blocker={blocker} />
            </span>
          )}
        </Fact>
        {blocker.resolvedAt !== null && (
          <Fact label={t('record.cleared')}>{date(blocker.resolvedAt)}</Fact>
        )}
        {blocker.closedAt !== null && (
          <Fact label={t('record.closed')}>{date(blocker.closedAt)}</Fact>
        )}
      </dl>
      {blocker.status === 'open' && (
        <p className="mt-2 text-sm text-text-muted">
          {t(blocker.acknowledgedAt === null ? 'record.notSeen' : 'record.seen')}
        </p>
      )}
    </section>
  );
}

/** Exactly what the server offers this person, the step that moves it on first. */
function Actions({ projectId, blocker, directory }: Shown & { readonly projectId: string }) {
  const { t } = useTranslation('blockers');
  const [open, setOpen] = useState<BlockerStep>();
  const steps = blocker.actions.filter((action) => action !== 'edit');
  return (
    <>
      {blocker.actions.length > 0 && (
        <div role="group" aria-label={t('action.label')} className="flex flex-wrap gap-2">
          {steps.map((step, index) => (
            <Button
              key={step}
              variant={index === 0 ? 'primary' : step === 'cancel' ? 'danger' : 'secondary'}
              onClick={() => {
                setOpen(step);
              }}
            >
              {t(`action.${step}`)}
            </Button>
          ))}
          {blocker.actions.includes('edit') && (
            <Link
              to={EDIT_PATH}
              params={{ projectId, blockerId: blocker.id }}
              className={buttonStyles('secondary')}
            >
              {t('action.edit')}
            </Link>
          )}
        </div>
      )}
      {/* Outside the list of offered steps: a step that was taken away must not lose the text. */}
      {open !== undefined && (
        <ActionDialog
          projectId={projectId}
          blocker={blocker}
          directory={directory}
          step={open}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}

function Details({ projectId, blocker, directory }: Shown & { readonly projectId: string }) {
  const { t } = useTranslation('blockers');
  const names = useNames(directory);
  const link = (search: Record<string, string>, label: string) => (
    <Link
      to={REGISTER_PATH}
      params={{ projectId }}
      search={search}
      className="inline-flex min-h-6 items-center underline underline-offset-4 max-md:min-h-11"
    >
      <bdi>{label}</bdi>
    </Link>
  );
  return (
    <Card title={t('record.details')}>
      {blocker.description !== null && (
        <p dir="auto" className="mb-3 whitespace-pre-line">
          {blocker.description}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3">
        <Fact label={t('record.reason')}>{t(`reason.${blocker.reasonCategory}`)}</Fact>
        <Fact label={t('record.impact')}>{t(`impact.${blocker.impactLevel}`)}</Fact>
        <Fact label={t('record.cause')}>{t(`cause.${blocker.causeClass}`)}</Fact>
        {blocker.locationId !== null && (
          <Fact label={t('record.place')}>
            {link({ place: blocker.locationId }, names.place(blocker.locationId))}
          </Fact>
        )}
        {blocker.wbsNodeId !== null && (
          <Fact label={t('record.activity')}>
            {link({ activity: blocker.wbsNodeId }, names.activity(blocker.wbsNodeId))}
          </Fact>
        )}
        {blocker.discipline !== null && (
          <Fact label={t('record.trade')}>{names.trade(blocker.discipline)}</Fact>
        )}
        {blocker.crewIdleCount !== null && (
          <Fact label={t('record.crew')}>{blocker.crewIdleCount}</Fact>
        )}
        {blocker.estimatedDelayDays !== null && (
          <Fact label={t('record.delay')}>{blocker.estimatedDelayDays}</Fact>
        )}
        {blocker.escalationLevel > 0 && (
          <Fact label={t('record.escalation')}>{blocker.escalationLevel}</Fact>
        )}
      </dl>
      {blocker.hasCost && <p className="mt-3 text-sm text-text-muted">{t('record.cost')}</p>}
    </Card>
  );
}
