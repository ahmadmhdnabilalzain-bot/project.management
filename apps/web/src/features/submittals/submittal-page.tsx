import type { SubmittalDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingText } from '../document-control/drawing-text';
import { DecisionComments } from './decision-comments';
import { DecisionPanel } from './decision-panel';
import { FilesCard } from './files-card';
import { reviewStrip } from './review-steps';
import { StepStrip } from './step-strip';
import { SubmittalActions } from './submittal-actions';
import { useSubmittal } from './submittal-queries';
import { SubmittalStateBadge, useSubmittalTitle } from './submittal-text';

const REGISTER_PATH = '/projects/$projectId/document-control/submittals';

/** One submittal: where its review stands, what it is, and what the caller may do with it. */
export function SubmittalPage() {
  const projectId = useProjectId() ?? '';
  const { submittalId = '' }: { submittalId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useSubmittal(user, projectId, submittalId);
  const { t } = useTranslation('document-control');

  if (data) return <Submittal projectId={projectId} submittal={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('submittals.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

function Submittal({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const date = (iso: string) => format.date(new Date(iso));
  const title = useSubmittalTitle()(submittal);
  const { discipline } = useDrawingText();
  useDocumentTitle(title);
  const steps = reviewStrip(
    submittal,
    {
      draft: t('submittals.state.draft'),
      closed: t('steps.closed'),
      unassigned: t('steps.unassigned'),
      date,
    },
    new Date(),
  );
  const details = [
    [t('submittals.field.kind'), t(`submittals.kind.${submittal.kind}`)],
    [
      t('submittals.field.disciplineCode'),
      submittal.disciplineCode === null ? null : discipline(submittal.disciplineCode),
    ],
    [t('submittals.field.specSection'), submittal.specSection],
    [t('submittals.field.countryOfOrigin'), submittal.countryOfOrigin],
    [t('submittals.field.drawingRef'), submittal.drawingRef],
    [t('submittals.column.heldBy'), submittal.ownerOrganisationName],
  ].filter((entry): entry is [string, string] => entry[1] !== null);
  const decidable = submittal.reviewSteps.filter((step) => step.choices.length > 0);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('submittals.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: submittal.ref ?? t('submittals.noRef') },
        ]}
        subtitle={
          // Its own box, or the header's column stretches the badge across the page.
          <div>
            <SubmittalStateBadge state={submittal.state} outcomeCode={submittal.outcomeCode} />
          </div>
        }
        actions={<SubmittalActions projectId={projectId} submittal={submittal} />}
      />
      <div className="flex flex-col gap-4">
        <StepStrip steps={steps} />
        {decidable.map((step) => (
          <DecisionPanel key={step.stepId} projectId={projectId} step={step} />
        ))}
        <DecisionComments steps={submittal.reviewSteps} />
        <FilesCard key={submittal.revisionId} projectId={projectId} submittal={submittal} />
        <Card>
          <Heading level={2} className="mb-3 text-lg">
            {t('submittals.details')}
          </Heading>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
            {details.map(([term, value]) => (
              <div key={term} className="contents">
                <dt className="text-sm text-text-muted">{term}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <Heading level={2} className="mb-3 text-lg">
            {t('submittals.revisions')}
          </Heading>
          <ul className="flex flex-col gap-2">
            {submittal.revisions.map((revision) => (
              <li key={revision.id} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">
                  {t('submittals.revisionNo', { number: revision.revisionNo })}
                </span>
                <SubmittalStateBadge state={revision.state} outcomeCode={revision.outcomeCode} />
                {revision.submittedAt && (
                  <span className="text-sm text-text-muted">
                    {t('submittals.sentOn', { date: date(revision.submittedAt) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
