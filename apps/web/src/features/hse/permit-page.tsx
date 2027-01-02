import type { PermitDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import { Badge, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useProjectId } from '../../shell/use-project-id';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { useSlotTime } from '../quality/slot-time';
import { AskDialog } from './ask-dialog';
import { CommandError } from './command-error';
import { PermitActions, type Asking } from './permit-actions';
import { usePermitCommand, type PermitCommand } from './permit-commands';
import { STATUS_TONE, useCompanyName } from './permit-names';
import { Checks, Conflicts, History, Reasons } from './permit-panels';
import { Documents } from './permit-documents';
import { usePermit, usePermitChoices } from './permit-queries';
import { Readings } from './permit-readings';
import { Team } from './permit-team';

/** One permit: what, where and until when, and what this person may do with it. */
export function PermitPage() {
  const { t } = useTranslation('hse');
  const projectId = useProjectId() ?? '';
  const { permitId = '' }: { permitId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const query = usePermit(user, projectId, permitId);
  useRefusableTitle(query.data?.ref ?? t('permits.title'), query.error);

  if (query.isPending) return <Skeleton />;
  if (isRefusal(query.error)) return <NotFoundPage />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('permits.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return <Record key={query.data.id} permit={query.data} projectId={projectId} />;
}

function Record({
  permit,
  projectId,
}: {
  readonly permit: PermitDetail;
  readonly projectId: string;
}) {
  const { t } = useTranslation('hse');
  const user = useSignedInUser();
  const slotTime = useSlotTime();
  const companyName = useCompanyName();
  const command = usePermitCommand(user, projectId, permit);
  const [asking, setAsking] = useState<Asking>();
  const choices = usePermitChoices(user, projectId);
  const canEdit = permit.actions.includes('edit');
  const run = (next: PermitCommand) => {
    command.mutate(next, {
      onSuccess: () => {
        setAsking(undefined);
      },
    });
  };

  return (
    <>
      <PageHeader
        title={permit.ref}
        breadcrumbs={[
          { label: t('permits.title'), to: `/projects/${projectId}/permits` },
          { label: permit.ref },
        ]}
        subtitle={
          <Badge tone={STATUS_TONE[permit.status]}>{t(`permit.state.${permit.status}`)}</Badge>
        }
        actions={
          <PermitActions
            permit={permit}
            isBusy={command.isPending}
            onRun={run}
            onAsk={(next) => {
              command.reset();
              setAsking(next);
            }}
          />
        }
      />
      {asking === undefined && <CommandError error={command.error} />}
      <p className="mb-4 text-lg font-medium">
        {t(permit.usableNow ? 'permit.usable' : 'permit.notUsable')}
      </p>
      <Reasons permit={permit} />
      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('permit.type')}>{t(`permit.kind.${permit.type}`)}</Fact>
        <Fact label={t('permit.holder')}>
          <bdi>{companyName(permit.holderName)}</bdi>
        </Fact>
        <Fact label={t('permit.starts')}>{slotTime(permit.validFrom)}</Fact>
        <Fact label={t('permit.ends')}>{slotTime(permit.validTo)}</Fact>
        {permit.description !== null && (
          <Fact label={t('permit.description')}>
            <bdi>{permit.description}</bdi>
          </Fact>
        )}
      </dl>
      {permit.limited && <p className="text-text-muted">{t('permit.limited')}</p>}
      {!permit.limited && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <Documents
              permit={permit}
              projectId={projectId}
              canChange={canEdit}
              isBusy={command.isPending}
              onRun={run}
            />
            {permit.team !== null && (
              <Team
                permit={permit}
                people={choices.data?.people ?? []}
                isBusy={command.isPending}
                onRun={run}
              />
            )}
            <Readings
              permit={permit}
              canRecord={permit.actions.includes('record')}
              isBusy={command.isPending}
              onRun={run}
            />
            <Checks permit={permit} />
            <Conflicts permit={permit} projectId={projectId} />
          </div>
          <History permit={permit} />
        </div>
      )}
      {asking !== undefined && (
        <AskDialog
          asking={asking}
          permit={permit}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setAsking(undefined);
          }}
          onRun={run}
        />
      )}
    </>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
