import type { InspectionDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import { Badge, Button, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CancelDialog } from './cancel-dialog';
import { ChecklistCard } from './checklist-card';
import { ChoicesError } from './choices-error';
import { CommandError } from './command-error';
import { Fact } from './fact';
import { InspectionFiles } from './inspection-files';
import { useInspectionKind } from './kind';
import { MaterialFacts } from './material-facts';
import { materialValues } from './material-fields';
import { attemptRef, STATUS_TONE, useNames } from './names';
import { NodePath } from './node-path';
import {
  useInspection,
  useInspectionChoices,
  useInspectionCommand,
  useRecordResult,
  type Command,
} from './queries';
import { RequestDialog } from './request-dialog';
import { BookingCard, EarlierAttempts, FollowUps, ResultWords } from './record-panels';
import { ResultForm } from './result-form';
import { SlotDialog } from './slot-dialog';
import { useSlotTime } from './slot-time';
import { NotFoundPage } from '../../routes/not-found-page';

type Asking = 'edit' | 'submit' | 'propose' | 'request' | 'cancel';

/** One request: what, where and when, the checklist, and the result. */
export function InspectionPage() {
  const { t } = useTranslation('quality');
  const projectId = useProjectId() ?? '';
  const { inspectionId = '' }: { inspectionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { words } = useInspectionKind();
  const query = useInspection(user, projectId, inspectionId);
  useRefusableTitle(query.data?.ref ?? t(`${words}.title`), query.error);

  if (query.isPending) return <Skeleton />;
  if (isRefusal(query.error)) return <NotFoundPage />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('inspection.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return <Record key={query.data.id} record={query.data} projectId={projectId} />;
}

function Record({
  record,
  projectId,
}: {
  readonly record: InspectionDetail;
  readonly projectId: string;
}) {
  const { t } = useTranslation('quality');
  const user = useSignedInUser();
  const { words: listWords, listTo } = useInspectionKind();
  const slotTime = useSlotTime();
  const { name } = useNames();
  const command = useInspectionCommand(user, projectId, record.id);
  const result = useRecordResult(user, projectId, record.id);
  const choices = useInspectionChoices(user, projectId);
  const [asking, setAsking] = useState<Asking>();
  const [hasUnsavedAnswers, setUnsaved] = useState(false);
  const [isSendHeld, setSendHeld] = useState(false);
  const noteUnsaved = useCallback((is: boolean) => {
    setUnsaved(is);
  }, []);
  const can = (action: InspectionDetail['actions'][number]) => record.actions.includes(action);
  const readsDetail = !record.isStatusOnly;
  // The server's actions say which side the caller is on.
  const isInspector = record.openStep !== null || can('draftActions') || can('accept');
  const ask = (next: Asking) => {
    command.reset();
    setAsking(next);
  };
  /** Where a refused change is told: beside what asked for it. */
  const refused = (...kinds: readonly Command['kind'][]) => {
    const kind = command.variables?.command.kind;
    return kind !== undefined && kinds.includes(kind) && asking === undefined ? (
      <CommandError error={command.error} />
    ) : null;
  };
  // A request is sent with the answers the server holds, not with what is still on the screen.
  const send = () => {
    setSendHeld(hasUnsavedAnswers);
    if (!hasUnsavedAnswers) ask('submit');
  };
  const run = (next: Command, onDone?: () => void) => {
    result.reset();
    command.mutate(
      { command: next, rowVersion: record.rowVersion },
      {
        onSuccess: () => {
          setAsking(undefined);
          onDone?.();
        },
      },
    );
  };
  const ref = attemptRef(record.ref, record.attemptNo);

  return (
    <>
      <PageHeader
        title={ref}
        breadcrumbs={[
          { label: t(`${listWords}.title`), to: listTo.replace('$projectId', projectId) },
          { label: ref },
        ]}
        subtitle={
          <Badge tone={STATUS_TONE[record.status]}>{t(`inspection.state.${record.status}`)}</Badge>
        }
        actions={
          <>
            {can('edit') && choices.data && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('edit');
                }}
              >
                {t('inspection.edit')}
              </Button>
            )}
            {can('cancel') && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('cancel');
                }}
              >
                {t('inspection.cancel')}
              </Button>
            )}
            {can('submit') && <Button onClick={send}>{t('inspection.send')}</Button>}
            {can('newAttempt') && (
              <Button
                disabled={command.isPending}
                onClick={() => {
                  run({ kind: 'attempt' });
                }}
              >
                {t('inspection.inspectAgain')}
              </Button>
            )}
          </>
        }
      />
      {refused('attempt')}
      {isSendHeld && hasUnsavedAnswers && (
        <p role="alert" className="mb-4 font-medium text-attention">
          {t('inspection.saveAnswersFirst')}
        </p>
      )}
      {can('edit') && <ChoicesError choices={choices} />}

      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('inspection.place')}>
          <NodePath node={record.location} />
        </Fact>
        <Fact label={t('inspection.workPackage')}>
          <NodePath node={record.workPackage} />
        </Fact>
        <Fact label={t('inspection.contractor')}>
          <bdi>{name(record.ownerName)}</bdi>
        </Fact>
        <Fact label={t('inspection.inspectedBy')}>
          {record.counterpartName ? (
            <bdi>{name(record.counterpartName)}</bdi>
          ) : (
            t('inspection.notSent')
          )}
        </Fact>
        <Fact label={t('inspection.agreedTime')}>
          {record.scheduledFor ? slotTime(record.scheduledFor) : t('inspection.noTime')}
        </Fact>
        {record.result && (
          <Fact label={t('inspection.result')}>{t(`inspection.outcome.${record.result}`)}</Fact>
        )}
        {record.noItpReason && (
          <Fact label={t('inspection.reason')}>
            <bdi>{record.noItpReason}</bdi>
          </Fact>
        )}
        {record.notes && (
          <Fact label={t('inspection.notes')}>
            <bdi>{record.notes}</bdi>
          </Fact>
        )}
        {record.cancelReason && (
          <Fact label={t('inspection.cancelledBecause')}>
            <bdi>{record.cancelReason}</bdi>
          </Fact>
        )}
        {record.material && <MaterialFacts material={record.material} />}
      </dl>

      {!readsDetail && <p className="text-text-muted">{t('inspection.statusOnly')}</p>}
      {readsDetail && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <ChecklistCard
            key={record.attemptNo}
            record={record}
            isInspector={isInspector}
            isBusy={command.isPending}
            onSave={(items, onSaved) => {
              run({ kind: 'checklist', body: { items } }, onSaved);
            }}
            onUnsavedChange={noteUnsaved}
          >
            {refused('checklist')}
          </ChecklistCard>
          <div className="flex min-w-0 flex-col gap-4">
            {record.openStep && (
              <ResultForm
                step={record.openStep}
                isBusy={result.isPending}
                hasUnsavedAnswers={hasUnsavedAnswers}
                onSave={(body, actions) => {
                  command.reset();
                  result.mutate({ record, body, actions });
                }}
              >
                <CommandError error={result.error} />
              </ResultForm>
            )}
            <ResultWords record={record} />
            {/* Keyed: a photo left open or a failed upload belongs to one attempt. */}
            <InspectionFiles key={record.attemptId} projectId={projectId} record={record} />
            <FollowUps record={record} isBusy={command.isPending} onRun={run}>
              {refused('done', 'accept')}
            </FollowUps>
            <BookingCard record={record} isBusy={command.isPending} onRun={run} onAsk={ask}>
              {refused('slot')}
            </BookingCard>
            <EarlierAttempts record={record} />
          </div>
        </div>
      )}

      {asking === 'edit' && choices.data && (
        <RequestDialog
          title={t('inspection.editTitle')}
          choices={choices.data}
          initial={{
            disciplineCode: record.disciplineCode,
            wbsNodeId: record.wbsNodeId,
            locationNodeId: record.locationNodeId,
            noItpReason: record.noItpReason ?? '',
            notes: record.notes ?? '',
            material: materialValues(record.material),
          }}
          isBusy={command.isPending}
          error={command.error}
          canMove={can('move')}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={({ disciplineCode: _fixed, wbsNodeId, locationNodeId, ...words }) => {
            run({
              kind: 'edit',
              body: can('move') ? { ...words, wbsNodeId, locationNodeId } : words,
            });
          }}
        />
      )}
      {(asking === 'submit' || asking === 'propose' || asking === 'request') && (
        <SlotDialog
          title={t(`inspection.slotTitle.${asking}`)}
          submitLabel={t(`inspection.slotSubmit.${asking}`)}
          isBusy={command.isPending}
          error={command.error}
          hold={
            asking === 'submit' && hasUnsavedAnswers ? t('inspection.saveAnswersFirst') : undefined
          }
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={(slot) => {
            run(
              asking === 'submit'
                ? { kind: 'submit', body: slot }
                : { kind: 'slot', body: { action: asking, ...slot } },
            );
          }}
        />
      )}
      {asking === 'cancel' && (
        <CancelDialog
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setAsking(undefined);
          }}
          onCancel={(reason) => {
            run({ kind: 'cancel', reason });
          }}
        />
      )}
    </>
  );
}
