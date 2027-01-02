import type { NcrAction, NcrDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { disciplineOf } from '../document-control/disciplines';
import { useNames } from '../quality/names';
import { NodePath } from '../quality/node-path';
import { CommandError } from './command-error';
import { DecisionCard } from './decision-card';
import { Fact } from './fact';
import { NcrCostCard } from './ncr-cost-card';
import { NcrDialog } from './ncr-dialog';
import { valuesOf } from './ncr-draft';
import { useNcr, useNcrChoices, useNcrCommand, type NcrCommand } from './ncr-queries';
import { NoteDialog, ReinspectionDialog, RespondDialog } from './ncr-step-dialogs';
import { NcrTimeline } from './ncr-timeline';
import { NCR_TONE, SEVERITY_TONE } from './ncr-tone';

/** One report: what is wrong, who answers, what was proposed and the step that is the reader's. */
export function NcrPage() {
  const { t } = useTranslation('defects');
  const projectId = useProjectId() ?? '';
  const { ncrId = '' }: { ncrId?: string } = useParams({ strict: false });
  const query = useNcr(useSignedInUser(), projectId, ncrId);
  useDocumentTitle(query.data?.ref ?? t('ncrs.title'));

  if (query.isPending) return <Skeleton />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('ncrs.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return <Record key={query.data.id} ncr={query.data} projectId={projectId} />;
}

/** The buttons of the header, in the order of the report's life. Cost has its own card. */
const STEPS = [
  'edit',
  'issue',
  'void',
  'acknowledge',
  'respond',
  'rectified',
  'reinspection',
  'close',
  'effectiveness',
] as const satisfies readonly NcrAction[];
type Step = (typeof STEPS)[number];

/** The steps that need nothing more than the click. */
const AT_ONCE = ['issue', 'acknowledge', 'close'] as const;
const QUIET: ReadonlySet<Step> = new Set(['edit', 'void']);

function Record({ ncr, projectId }: { readonly ncr: NcrDetail; readonly projectId: string }) {
  const { t } = useTranslation(['defects', 'document-control']);
  const format = useFormatters();
  const { name } = useNames();
  const user = useSignedInUser();
  const choices = useNcrChoices(user, projectId);
  const command = useNcrCommand(user, projectId, ncr.id);
  const [asking, setAsking] = useState<Step>();
  const discipline = disciplineOf(ncr.disciplineCode);
  const close = () => {
    setAsking(undefined);
  };
  const run = (next: NcrCommand, done: () => void = close) => {
    command.mutate({ command: next, rowVersion: ncr.rowVersion }, { onSuccess: done });
  };
  const take = (step: Step) => {
    command.reset();
    const atOnce = AT_ONCE.find((one) => one === step);
    if (atOnce) run({ kind: atOnce });
    else setAsking(step);
  };
  const dialog = { isBusy: command.isPending, error: command.error, onClose: close };
  const lastKind = command.variables?.command.kind;
  // A refusal of a click shows on the page; one from a dialog shows in the dialog.
  const pageError =
    lastKind === 'decide' || AT_ONCE.some((one) => one === lastKind) ? command.error : null;
  const latest = ncr.responses.at(-1);

  return (
    <>
      <PageHeader
        title={ncr.ref}
        breadcrumbs={[
          { label: t('ncrs.title'), to: `/projects/${projectId}/ncrs` },
          { label: ncr.ref },
        ]}
        subtitle={
          <span className="flex flex-wrap gap-2">
            <Badge tone={NCR_TONE[ncr.status]}>{t(`ncr.state.${ncr.status}`)}</Badge>
            <Badge tone={SEVERITY_TONE[ncr.severity]}>
              {t(`ncr.severityOption.${ncr.severity}`)}
            </Badge>
          </span>
        }
        actions={STEPS.filter(
          (step) => ncr.actions.includes(step) && (step !== 'edit' || choices.data),
        ).map((step) => (
          <Button
            key={step}
            variant={QUIET.has(step) ? 'secondary' : 'primary'}
            disabled={command.isPending}
            onClick={() => {
              take(step);
            }}
          >
            {t(`step.${step}`)}
          </Button>
        ))}
      />
      <CommandError error={asking === undefined ? pageError : null} />
      <p className="mb-1 font-medium break-words">
        <bdi>{ncr.category}</bdi>
      </p>
      <p className="mb-4 text-lg break-words">
        <bdi>{ncr.description}</bdi>
      </p>
      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('snag.place')}>
          <NodePath node={ncr.location} />
        </Fact>
        <Fact label={t('snag.discipline')}>
          {discipline ? t(`document-control:discipline.${discipline}`) : ncr.disciplineCode}
        </Fact>
        <Fact label={t('ncr.responsible')}>
          <bdi>{name(ncr.responsibleName)}</bdi>
        </Fact>
        <Fact label={t('ncr.raisedBy')}>
          <bdi>{name(ncr.issuerName)}</bdi>
        </Fact>
        {ncr.respondingName && ncr.respondingOrgId !== ncr.responsibleOrgId && (
          <Fact label={t('ncr.responder')}>
            <bdi>{name(ncr.respondingName)}</bdi>
          </Fact>
        )}
        <Fact label={t('ncr.source')}>
          {t(`ncr.sourceKind.${ncr.sourceKind}`)}
          {ncr.sourceRef && (
            <>
              {' '}
              <bdi>{ncr.sourceRef}</bdi>
            </>
          )}
        </Fact>
        <Fact label={t('snag.due')}>
          {ncr.dueAt ? format.date(new Date(ncr.dueAt)) : t('snag.noDue')}
        </Fact>
        {ncr.workPackage && (
          <Fact label={t('ncr.workPackage')}>
            <NodePath node={ncr.workPackage} />
          </Fact>
        )}
        {ncr.causesDelay && ncr.affectedWorkPackage && ncr.affectedLocation && (
          <Fact label={t('ncr.delayTitle')}>
            <NodePath node={ncr.affectedWorkPackage} /> · <NodePath node={ncr.affectedLocation} />
            {ncr.delayDaysEstimate !== null && (
              <span className="block text-sm">
                {t('ncr.delayValue', { count: ncr.delayDaysEstimate })}
              </span>
            )}
          </Fact>
        )}
        {ncr.reinspectionRef && (
          <Fact label={t('reinspection.request')}>
            <bdi>{ncr.reinspectionRef}</bdi>
          </Fact>
        )}
        {ncr.voidReason && (
          <Fact label={t('ncr.voidReason')}>
            <bdi>{ncr.voidReason}</bdi>
          </Fact>
        )}
      </dl>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {latest && <ProposedAction round={latest} />}
          {ncr.openStep && ncr.status === 'rca_proposed' && (
            <DecisionCard
              title={t('accept.title')}
              body={t('accept.body')}
              passLabel={t('accept.pass')}
              commentHint={t('accept.commentHint')}
              canReturn
              isBusy={command.isPending}
              onDecide={(body) => {
                if (ncr.openStep) run({ kind: 'decide', step: ncr.openStep, body });
              }}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <NcrCostCard
            ncr={ncr}
            projectId={projectId}
            isBusy={command.isPending}
            error={command.error}
            onOpen={() => {
              command.reset();
            }}
            onSave={run}
          />
          <NcrTimeline ncr={ncr} />
        </div>
      </div>
      {asking === 'edit' && choices.data && (
        <NcrDialog
          {...dialog}
          choices={choices.data}
          initial={valuesOf(ncr)}
          onSave={({ sourceKind: _, sourceRequestId: __, ...body }) => {
            run({ kind: 'edit', body });
          }}
        />
      )}
      {asking === 'respond' && (
        <RespondDialog
          {...dialog}
          onSave={(body) => {
            run({ kind: 'respond', body });
          }}
        />
      )}
      {asking === 'reinspection' && (
        <ReinspectionDialog
          {...dialog}
          options={ncr.reinspectionOptions}
          onSave={(inspectionRequestId) => {
            run({ kind: 'reinspection', inspectionRequestId });
          }}
        />
      )}
      {asking === 'void' && (
        <NoteDialog
          {...dialog}
          title={t('step.void')}
          label={t('ncr.voidReason')}
          saveLabel={t('step.void')}
          onSave={(reason) => {
            run({ kind: 'void', reason });
          }}
        />
      )}
      {(asking === 'rectified' || asking === 'effectiveness') && (
        <NoteDialog
          {...dialog}
          title={t(`step.${asking}`)}
          label={t(`note.${asking}`)}
          saveLabel={t('ncr.save')}
          onSave={(note) => {
            run({ kind: asking, note });
          }}
        />
      )}
    </>
  );
}

function ProposedAction({ round }: { readonly round: NcrDetail['responses'][number] }) {
  const { t } = useTranslation('defects');
  const format = useFormatters();
  return (
    <Card title={t('action.title', { ref: round.capaRef })}>
      <dl className="flex flex-col gap-3">
        <Fact label={t('respond.cause')}>
          {t(`ncr.rootCause.${round.rootCauseCategory}`)}
          <span className="block">
            <bdi>{round.rootCauseNarrative}</bdi>
          </span>
        </Fact>
        <Fact label={t('respond.disposition')}>
          {t(`ncr.disposition.${round.proposedDisposition}`)}
        </Fact>
        <Fact label={t('respond.corrective')}>
          <bdi>{round.correctiveAction}</bdi>
        </Fact>
        <Fact label={t('respond.preventive')}>
          <bdi>{round.preventiveAction}</bdi>
        </Fact>
        <Fact label={t('respond.dueOn')}>{format.date(new Date(round.actionDueOn))}</Fact>
      </dl>
    </Card>
  );
}
