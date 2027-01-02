import type { MeetingActionCommand, MeetingActionDetailResponse } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Button,
  Card,
  Dialog,
  ErrorState,
  PageHeader,
  Skeleton,
  TextArea,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ActionFiles } from './action-files';
import { ActionDetails } from './action-details';
import { ActionState } from './action-row';
import { type StepCommand, useAction, useActionCommand } from './actions-queries';
import { CommandError, isOvertaken } from './command-error';
import { textOf } from './item-text';
import { useLanguage } from '../../i18n/use-language';
import { useCompanyName } from './meeting-text';
import { ACTIONS_PATH } from './paths';

const isStep = (command: MeetingActionCommand): command is StepCommand => command !== 'check';

/** Steps that do not go without words: what was done, or why it is not accepted. */
const NEEDS_NOTE: readonly StepCommand[] = ['reportDone', 'sendBack'];

export function ActionPage() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const { actionId = '' }: { actionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useAction(user, projectId, actionId);
  useDocumentTitle(data ? data.ref : t('actions.title'));

  if (data) return <Action projectId={projectId} action={data} />;
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

function Action({
  projectId,
  action,
}: {
  readonly projectId: string;
  readonly action: MeetingActionDetailResponse;
}) {
  const { t } = useTranslation('meetings');
  const language = useLanguage();
  const format = useFormatters();
  const companyName = useCompanyName();
  // The action as it was when the person was asked: trying again is replayed, not repeated.
  const [asking, setAsking] = useState<{
    readonly command: StepCommand;
    readonly action: MeetingActionDetailResponse;
  }>();

  return (
    <>
      <PageHeader
        title={t('actions.one')}
        breadcrumbs={[
          { label: t('actions.title'), to: ACTIONS_PATH.replace('$projectId', projectId) },
          { label: action.ref },
        ]}
        subtitle={<ActionState action={action} />}
        actions={action.actions.filter(isStep).map((command) => (
          <Button
            key={command}
            variant={command === 'reportDone' || command === 'accept' ? 'primary' : 'secondary'}
            onClick={() => {
              setAsking({ command, action });
            }}
          >
            {t(`actions.command.${command}`)}
          </Button>
        ))}
      />
      <p dir="auto" className="mb-4 max-w-3xl wrap-anywhere">
        {textOf(action, language)}
      </p>
      <div className="grid max-w-6xl items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="xl:order-2">
          <ActionDetails projectId={projectId} action={action} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <ActionFiles
            projectId={projectId}
            actionId={action.id}
            mayAdd={action.actions.includes('reportDone')}
          />
          <Card title={t('actions.history')}>
            {action.history.length === 0 && (
              <p className="text-text-muted">{t('actions.noHistory')}</p>
            )}
            <ol>
              {action.history.map((entry) => (
                <li
                  key={`${entry.at}-${entry.kind}`}
                  className="border-b border-divider py-2 last:border-b-0"
                >
                  <p className="font-medium">
                    {t(`actions.event.${entry.kind}`)}
                    <span className="text-sm font-normal text-text-muted">
                      {' · '}
                      <bdi>{companyName(entry.organisationName)}</bdi>
                      {' · '}
                      {format.date(new Date(entry.at))}
                    </span>
                  </p>
                  {entry.selfChecked && (
                    <p className="text-sm text-text-muted">{t('actions.selfChecked')}</p>
                  )}
                  {entry.note && <p dir="auto">{entry.note}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      {asking && (
        <StepDialog
          projectId={projectId}
          {...asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
    </>
  );
}

function StepDialog({
  projectId,
  command,
  action,
  onClose,
}: {
  readonly projectId: string;
  readonly command: StepCommand;
  readonly action: MeetingActionDetailResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('meetings');
  const form = useId();
  const user = useSignedInUser();
  const step = useActionCommand(user, projectId);
  const [note, setNote] = useState('');
  const [isChecked, setChecked] = useState(false);
  const isMissing = NEEDS_NOTE.includes(command) && note.trim() === '';

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    if (isMissing) return;
    step.mutate({ command, action, note }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(`actions.command.${command}`)}
      description={t(`actions.confirm.${command}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('dismiss')}
          </Button>
          <Button
            type="submit"
            form={form}
            disabled={isOvertaken(step.error)}
            isLoading={step.isPending}
          >
            {t(`actions.command.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        {step.error && <CommandError error={step.error} />}
        <TextArea
          label={t('actions.note')}
          value={note}
          maxLength={500}
          dir="auto"
          required={NEEDS_NOTE.includes(command)}
          error={isChecked && isMissing ? t('formError.required') : undefined}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
