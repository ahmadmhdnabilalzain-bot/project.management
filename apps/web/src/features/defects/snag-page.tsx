import type { SnagDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { disciplineOf } from '../document-control/disciplines';
import { useNames } from '../quality/names';
import { NodePath } from '../quality/node-path';
import { Fact } from './fact';
import { NoteDialog } from './ncr-step-dialogs';
import { AssignDialog } from './assign-dialog';
import { CommandError } from './command-error';
import { DecisionCard } from './decision-card';
import { RecordFilesCard } from './record-files-card';
import { SnagDialog } from './snag-dialog';
import {
  snagsKey,
  useSnag,
  useSnagChoices,
  useSnagCommand,
  type SnagCommand,
} from './snag-queries';
import { SNAG_TONE } from './snag-tone';

/** One snag: what and where, who has it, its photos, and the step that waits on the reader. */
export function SnagPage() {
  const { t } = useTranslation('defects');
  const projectId = useProjectId() ?? '';
  const { snagId = '' }: { snagId?: string } = useParams({ strict: false });
  const query = useSnag(useSignedInUser(), projectId, snagId);
  useDocumentTitle(query.data?.ref ?? t('snags.title'));

  if (query.isPending) return <Skeleton />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('snags.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return <Record key={query.data.id} snag={query.data} projectId={projectId} />;
}

function Record({ snag, projectId }: { readonly snag: SnagDetail; readonly projectId: string }) {
  const { t } = useTranslation(['defects', 'document-control']);
  const format = useFormatters();
  const { name } = useNames();
  const user = useSignedInUser();
  const can = useCan();
  const choices = useSnagChoices(user, projectId);
  const command = useSnagCommand(user, projectId, snag.id);
  const [asking, setAsking] = useState<'edit' | 'assign' | 'waive'>();
  const discipline = disciplineOf(snag.disciplineCode);
  const isFinished = snag.status === 'accepted' || snag.status === 'waived';
  const mayAddPhoto =
    !isFinished &&
    (can('snag:fix') || can('snag:create')) &&
    [snag.ownerOrgId, snag.fixingOrgId].includes(user.organisationId);
  const close = () => {
    setAsking(undefined);
  };
  const ask = (next: 'edit' | 'assign' | 'waive') => {
    command.reset();
    setAsking(next);
  };
  const run = (next: SnagCommand) => {
    command.mutate({ command: next, rowVersion: snag.rowVersion }, { onSuccess: close });
  };
  const decided =
    command.variables?.command.kind === 'decide' && asking === undefined ? command.error : null;

  return (
    <>
      <PageHeader
        title={snag.ref}
        breadcrumbs={[
          { label: t('snags.title'), to: `/projects/${projectId}/snags` },
          { label: snag.ref },
        ]}
        subtitle={<Badge tone={SNAG_TONE[snag.status]}>{t(`snag.state.${snag.status}`)}</Badge>}
        actions={
          <>
            {snag.actions.includes('edit') && choices.data && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('edit');
                }}
              >
                {t('snag.edit')}
              </Button>
            )}
            {snag.actions.includes('waive') && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('waive');
                }}
              >
                {t('waive.open')}
              </Button>
            )}
            {snag.actions.includes('assign') && choices.data && (
              <Button
                onClick={() => {
                  ask('assign');
                }}
              >
                {t('assign.open')}
              </Button>
            )}
          </>
        }
      />
      <p className="mb-4 text-lg break-words">
        <bdi>{snag.title}</bdi>
      </p>
      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('snag.place')}>
          <NodePath node={snag.location} />
        </Fact>
        <Fact label={t('snag.discipline')}>
          {discipline ? t(`document-control:discipline.${discipline}`) : snag.disciplineCode}
        </Fact>
        <Fact label={t('snag.loggedBy')}>
          <bdi>{name(snag.ownerName)}</bdi> · {format.date(new Date(snag.loggedAt))}
        </Fact>
        <Fact label={t('snag.assignedTo')}>
          {snag.assignedName ? <bdi>{name(snag.assignedName)}</bdi> : t('snag.unassigned')}
        </Fact>
        {snag.fixingName && snag.fixingOrgId !== snag.assignedOrgId && (
          <Fact label={t('snag.repairedBy')}>
            <bdi>{name(snag.fixingName)}</bdi>
          </Fact>
        )}
        <Fact label={t('snag.due')}>
          {snag.dueOn ? format.date(new Date(snag.dueOn)) : t('snag.noDue')}
        </Fact>
        <Fact label={t('snag.priority')}>{t('snag.priorityValue', { value: snag.priority })}</Fact>
        <Fact label={t('snag.criticality')}>{t(`snag.criticalityOption.${snag.criticality}`)}</Fact>
        {snag.waivedReason !== null && snag.waivedAt !== null && (
          <Fact label={t('waive.fact', { date: format.date(new Date(snag.waivedAt)) })}>
            <bdi>{snag.waivedReason}</bdi>
          </Fact>
        )}
        {snag.description && (
          <Fact label={t('snag.details')}>
            <bdi>{snag.description}</bdi>
          </Fact>
        )}
      </dl>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <RecordFilesCard
          projectId={projectId}
          recordType="snag"
          recordId={snag.id}
          queryKey={snagsKey(user, projectId)}
          mayAdd={mayAddPhoto}
        />
        <div className="flex min-w-0 flex-col gap-4">
          {snag.openStep &&
            snag.status !== 'open' &&
            snag.status !== 'accepted' &&
            snag.status !== 'waived' && (
              <DecisionCard
                key={snag.status}
                title={t(`decision.${snag.status}.title`)}
                body={t(`decision.${snag.status}.body`)}
                passLabel={t(`decision.${snag.status}.pass`)}
                commentHint={t('decision.commentHint')}
                canReturn={snag.status !== 'assigned'}
                isBusy={command.isPending}
                onDecide={(body) => {
                  if (snag.openStep) run({ kind: 'decide', step: snag.openStep, body });
                }}
              >
                <CommandError error={decided} />
              </DecisionCard>
            )}
          <History history={snag.history} />
        </div>
      </div>
      {asking === 'edit' && choices.data && (
        <SnagDialog
          choices={choices.data}
          initial={{
            title: snag.title,
            description: snag.description ?? '',
            locationNodeId: snag.locationNodeId,
            disciplineCode: snag.disciplineCode,
            priority: String(snag.priority),
            criticality: snag.criticality,
          }}
          isPlaceKept={snag.status !== 'open'}
          isBusy={command.isPending}
          error={command.error}
          onClose={close}
          onSave={(body) => {
            run({ kind: 'edit', body });
          }}
        />
      )}
      {asking === 'waive' && (
        <NoteDialog
          title={t('waive.title')}
          label={t('waive.reason')}
          saveLabel={t('waive.save')}
          isBusy={command.isPending}
          error={command.error}
          onClose={close}
          onSave={(reason) => {
            run({ kind: 'waive', body: { reason } });
          }}
        />
      )}
      {asking === 'assign' && choices.data && (
        <AssignDialog
          companies={choices.data.companies}
          mainContractors={choices.data.mainContractors}
          isBusy={command.isPending}
          error={command.error}
          onClose={close}
          onSave={(body) => {
            run({ kind: 'assign', body });
          }}
        />
      )}
    </>
  );
}

function History({ history }: Pick<SnagDetail, 'history'>) {
  const { t } = useTranslation('defects');
  const format = useFormatters();
  return (
    <Card title={t('history.title')}>
      <ol className="flex flex-col gap-1">
        {history.map((entry) => (
          <li key={`${entry.at}-${entry.to}`}>
            <div className="flex flex-wrap justify-between gap-2">
              <span>{t(`snag.state.${entry.to}`)}</span>
              <span className="text-sm text-text-muted">{format.dateTime(new Date(entry.at))}</span>
            </div>
            {entry.comment && (
              <p className="text-sm break-words text-text-muted">
                <bdi>{entry.comment}</bdi>
              </p>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
