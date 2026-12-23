import type { InspectionDetail, InspectionNode } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Dialog,
  ErrorState,
  PageHeader,
  Skeleton,
  TextArea,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ChecklistCard } from './checklist-card';
import { CommandError } from './command-error';
import { attemptRef, STATUS_TONE, useNames } from './names';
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

type Asking = 'edit' | 'submit' | 'propose' | 'request' | 'cancel';

/** One request: what, where and when, the checklist, and the result. */
export function InspectionPage() {
  const { t } = useTranslation('quality');
  const projectId = useProjectId() ?? '';
  const { inspectionId = '' }: { inspectionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const query = useInspection(user, projectId, inspectionId);
  useDocumentTitle(query.data?.ref ?? t('inspections.title'));

  if (query.isPending) return <Skeleton />;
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
  const slotTime = useSlotTime();
  const { name, path } = useNames();
  const command = useInspectionCommand(user, projectId, record.id);
  const result = useRecordResult(user, projectId, record.id);
  const choices = useInspectionChoices(user, projectId);
  const [asking, setAsking] = useState<Asking>();
  const [reason, setReason] = useState('');
  const can = (action: InspectionDetail['actions'][number]) => record.actions.includes(action);
  // The server leaves the requester's words out for whoever is told the status and result only.
  const readsDetail = record.noItpReason !== null;
  // The server's actions say which side the caller is on.
  const isInspector = record.openStep !== null || can('draftActions') || can('accept');
  const ask = (next: Asking) => {
    command.reset();
    setAsking(next);
  };
  const run = (next: Command) => {
    command.mutate(
      { command: next, rowVersion: record.rowVersion },
      {
        onSuccess: () => {
          setAsking(undefined);
        },
      },
    );
  };
  const ref = attemptRef(record.ref, record.attemptNo);
  const node = (of: InspectionNode) => <bdi>{path(of)}</bdi>;

  return (
    <>
      <PageHeader
        title={ref}
        breadcrumbs={[
          { label: t('inspections.title'), to: `/projects/${projectId}/quality` },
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
            {can('submit') && (
              <Button
                onClick={() => {
                  ask('submit');
                }}
              >
                {t('inspection.send')}
              </Button>
            )}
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
      {asking === undefined && <CommandError error={command.error ?? result.error} />}

      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('inspection.place')}>{node(record.location)}</Fact>
        <Fact label={t('inspection.workPackage')}>{node(record.workPackage)}</Fact>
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
      </dl>

      {!readsDetail && <p className="text-text-muted">{t('inspection.statusOnly')}</p>}
      {readsDetail && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <ChecklistCard
            key={`${record.attemptNo}-${record.rowVersion}`}
            record={record}
            isInspector={isInspector}
            isBusy={command.isPending}
            onSave={(items) => {
              run({ kind: 'checklist', body: { items } });
            }}
          />
          <div className="flex min-w-0 flex-col gap-4">
            {record.openStep && (
              <ResultForm
                step={record.openStep}
                isBusy={result.isPending}
                onSave={(body, actions) => {
                  result.mutate({ record, body, actions });
                }}
              />
            )}
            <ResultWords record={record} />
            <FollowUps record={record} isBusy={command.isPending} onRun={run} />
            <BookingCard record={record} isBusy={command.isPending} onRun={run} onAsk={ask} />
            <EarlierAttempts record={record} />
          </div>
        </div>
      )}

      {asking === 'edit' && choices.data && (
        <RequestDialog
          choices={choices.data}
          initial={{
            disciplineCode: record.disciplineCode,
            wbsNodeId: record.wbsNodeId,
            locationNodeId: record.locationNodeId,
            noItpReason: record.noItpReason ?? '',
            notes: record.notes ?? '',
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
      <Dialog
        isOpen={asking === 'cancel'}
        onClose={() => {
          setAsking(undefined);
        }}
        title={t('inspection.cancelTitle')}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAsking(undefined);
              }}
            >
              {t('inspection.close')}
            </Button>
            <Button
              variant="danger"
              disabled={reason.trim() === '' || command.isPending}
              onClick={() => {
                run({ kind: 'cancel', reason: reason.trim() });
              }}
            >
              {t('inspection.cancel')}
            </Button>
          </>
        }
      >
        <TextArea
          label={t('inspection.cancelReason')}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        <CommandError error={command.error} />
      </Dialog>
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
