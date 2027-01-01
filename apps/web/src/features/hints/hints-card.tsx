import type { Hint, HintRunMode, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useRevisionFiles } from '../submittals/file-queries';
import { AdoptDialog } from './adopt-dialog';
import { HintItem } from './hint-item';
import { useHintAction, useHintRuns, useHints } from './queries';

/** The sender asks on their own draft; a reviewer only while a step of theirs is open. */
function modeOf(submittal: SubmittalDetail, organisationId: string | null): HintRunMode | null {
  if (submittal.state === 'draft') {
    return submittal.ownerOrganisationId === organisationId ? 'pre_submission' : null;
  }
  const mayDecide = submittal.reviewSteps.some((step) => step.choices.length > 0);
  return mayDecide && submittal.ownerOrganisationId !== organisationId ? 'review' : null;
}

export function HintsCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('hints');
  const can = useCan();
  const user = useSignedInUser();
  const hints = useHints(user, projectId, submittal.revisionId);
  const { start, runs, isRunning, ended } = useHintRuns(user, projectId, submittal.revisionId);
  const action = useHintAction(user, projectId);
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const [adopting, setAdopting] = useState<Hint>();

  if (hints.isOff) return null;
  const mode = can('ai_hint:request') ? modeOf(submittal, user.organisationId) : null;
  const all = hints.data ?? [];
  // Nothing to read and nothing to ask for: the card would only take up room.
  if (mode === null && all.length === 0) return null;

  const open = all.filter((hint) => hint.status === 'shown');
  const settled = all.filter((hint) => hint.status !== 'shown');
  const reason = runs.find((run) => run.unavailableReason !== null)?.unavailableReason;
  const item = (hint: Hint) => (
    <HintItem
      key={hint.id}
      hint={hint}
      fileName={files.data?.find((file) => file.id === hint.attachmentId)?.filename}
      mayAdopt={can('ai_hint:adopt') && mode === 'review'}
      mayJudge={can('ai_hint:feedback')}
      isBusy={action.isPending}
      onAct={action.mutate}
      onAdopt={(chosen) => {
        action.reset();
        setAdopting(chosen);
      }}
    />
  );

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">
          {t('never')} {t('private')} {t('practice')}
        </p>
        {mode !== null && (
          <div>
            <Button
              variant="secondary"
              isLoading={isRunning}
              onClick={() => {
                start.mutate(mode);
              }}
            >
              {t('ask')}
            </Button>
          </div>
        )}
        {isRunning && (
          <p role="status" className="text-sm text-text-muted">
            {t('asking')}
          </p>
        )}
        {ended && reason !== undefined && reason !== null && (
          <p role="alert" className="text-sm">
            {t(`unavailable.${reason}`)}
          </p>
        )}
        {ended && reason === undefined && all.length === 0 && (
          <p role="status" className="text-sm text-text-muted">
            {t('none')}
          </p>
        )}
        {start.error && <ErrorState title={t('failed')} error={start.error} headingLevel={3} />}
        {hints.error && hints.data === undefined && (
          <ErrorState
            title={t('failed')}
            error={hints.error}
            headingLevel={3}
            onRetry={() => void hints.refetch()}
          />
        )}
        {action.error && adopting === undefined && (
          <ErrorState title={t('failed')} error={action.error} headingLevel={3} />
        )}
        {open.length > 0 && <ul className="flex flex-col gap-3">{open.map(item)}</ul>}
        {settled.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer content-center text-sm">
              {t('dealtWith', { count: settled.length })}
            </summary>
            <ul className="flex flex-col gap-3">{settled.map(item)}</ul>
          </details>
        )}
      </div>
      {adopting !== undefined && (
        <AdoptDialog
          hint={adopting}
          error={action.error}
          isPending={action.isPending}
          onClose={() => {
            setAdopting(undefined);
          }}
          onSave={(comment) => {
            action.mutate(
              { kind: 'adopt', hint: adopting, comment },
              {
                onSuccess: () => {
                  setAdopting(undefined);
                },
              },
            );
          }}
        />
      )}
    </Card>
  );
}
