import type { SubmittalDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShowcaseSubmittalPanel } from 'virtual:showcase';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingText } from '../document-control/drawing-text';
import { answerOf, documentsOf } from './answer';
import { AnswerCard } from './answer-card';
import { ReadyDocuments } from './answer-documents';
import { AnswerStage } from './answer-stage';
import { DecisionComments } from './decision-comments';
import { DatesCard } from './dates-card';
import { DecisionArea } from './decision-panel';
import { DocumentStage } from './document-stage';
import { FilesCard } from './files-card';
import { ReviewNotes } from './markup/notes';
import { MarkupProvider } from './markup/provider';
import { reviewStrip } from './review-steps';
import { SentCard } from './send/sent-card';
import { SignatureCard } from './signing/signature-card';
import { StepStrip } from './step-strip';
import { SubmittalActions } from './submittal-actions';
import { useSubmittal, useWatchCopies } from './submittal-queries';
import { TurnLine } from './turn-line';
import { useWorkPackageName } from './work-packages';
import { PointsCard } from './points/points-card';
import { SubmittalStateBadge, useSubmittalTitle } from './submittal-text';

const REGISTER_PATH = '/projects/$projectId/document-control/submittals';

/** One submittal: where its review stands, what it is, and what the caller may do with it. */
export function SubmittalPage() {
  const projectId = useProjectId() ?? '';
  const { submittalId = '' }: { submittalId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useSubmittal(user, projectId, submittalId);
  useWatchCopies(user, projectId, data);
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
  const { t, i18n } = useTranslation('document-control');
  const format = useFormatters();
  const date = (iso: string) => format.date(new Date(iso));
  const title = useSubmittalTitle()(submittal);
  const { discipline } = useDrawingText();
  const packageName = useWorkPackageName();
  useDocumentTitle(title);
  // Chosen from the list of files, and forgotten with the revision it belongs to.
  const [chosen, setChosen] = useState<{ revisionId: string; fileId: string }>();
  const chosenId = chosen?.revisionId === submittal.revisionId ? chosen.fileId : undefined;
  const stage = useRef<HTMLDivElement>(null);
  const show = (fileId: string) => {
    setChosen({ revisionId: submittal.revisionId, fileId });
    // Stacked on a phone, the document is above the list it was chosen from.
    if (stage.current && 'scrollIntoView' in stage.current) {
      stage.current.scrollIntoView({ block: 'nearest' });
    }
  };
  const answer = answerOf(submittal);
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
  type Detail<T> = readonly [term: string, value: T, dir?: 'ltr' | 'rtl'];
  const rows: readonly Detail<string | null>[] = [
    [t('submittals.field.kind'), t(`submittals.kind.${submittal.kind}`)],
    [
      t('submittals.field.disciplineCode'),
      submittal.disciplineCode === null ? null : discipline(submittal.disciplineCode),
    ],
    [t('submittals.field.specSection'), submittal.specSection],
    [t('submittals.field.countryOfOrigin'), submittal.countryOfOrigin],
    [t('submittals.field.sampleDescription'), submittal.sampleDescription],
    [t('submittals.field.drawingRef'), submittal.drawingRef],
    [
      t('submittals.field.proposedAs'),
      submittal.proposedAs === null ? null : t(`submittals.proposedAs.${submittal.proposedAs}`),
    ],
    [t('submittals.field.companyName'), submittal.companyName],
    [t('submittals.field.tradeLicenceNo'), submittal.tradeLicenceNo],
    [t('submittals.field.companyClassification'), submittal.companyClassification],
    [t('submittals.field.approvedActivities'), submittal.approvedActivities],
    [t('submittals.field.companyReferences'), submittal.companyReferences],
    [t('submittals.field.municipalityNote'), submittal.municipalityNote],
    // A path of codes and names reads in the reader's direction, not in that of its first code.
    [
      t('submittals.field.wbsNodeId'),
      submittal.workPackage && packageName(submittal.workPackage),
      i18n.dir(),
    ],
    // Who it came from; who has it now is the line at the top of the page.
    [
      t(submittal.state === 'draft' ? 'submittals.preparedBy' : 'submittals.submittedBy'),
      submittal.ownerOrganisationName,
    ],
  ];
  const details = rows.filter((row): row is Detail<string> => row[1] !== null);

  return (
    <MarkupProvider
      key={submittal.revisionId}
      projectId={projectId}
      submittal={submittal}
      chosenId={chosenId}
      onShowFile={show}
    >
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('submittals.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: submittal.ref ?? t('submittals.noRef') },
        ]}
        mark={<SubmittalStateBadge state={submittal.state} outcomeCode={submittal.outcomeCode} />}
        actions={<SubmittalActions projectId={projectId} submittal={submittal} />}
      />
      {/* Whose turn and how far, a line each: the drawing starts high. */}
      <div className="flex flex-col gap-2">
        {answer && (
          <AnswerCard projectId={projectId} submittal={submittal} answer={answer} onShow={show} />
        )}
        <TurnLine submittal={submittal} />
        {/* Once there is an answer the document comes next, and the trail follows it. */}
        {!answer && <StepStrip steps={steps} />}
      </div>
      {/* The document beside what is said and decided about it; on a narrow screen, above it. */}
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div ref={stage} className="min-w-0 has-data-expanded:z-50 lg:sticky lg:top-10">
          <AnswerStage
            projectId={projectId}
            submittal={submittal}
            chosenId={chosenId}
            onShow={show}
          >
            {(fileId) => (
              <DocumentStage projectId={projectId} submittal={submittal} chosenId={fileId} />
            )}
          </AnswerStage>
        </div>
        {/* Pinned with the drawing and scrolled by itself: the decision is first, and stays. */}
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-10 lg:-m-1 lg:max-h-[calc(100dvh-3.5rem)] lg:overflow-y-auto lg:p-1">
          <div id="decision-area" className="contents">
            <DecisionArea projectId={projectId} submittal={submittal} />
          </div>
          <PointsCard key={submittal.revisionId} projectId={projectId} submittal={submittal} />
          <ReviewNotes />
          {/* The words of the answer are at the top of the page. */}
          <DecisionComments
            steps={submittal.reviewSteps.filter((step) => step.stepId !== answer?.stepId)}
          />
          <SignatureCard projectId={projectId} submittal={submittal} />
          <ShowcaseSubmittalPanel
            reference={submittal.ref}
            titleEn={submittal.titleEn}
            titleAr={submittal.titleAr}
            revisionNo={submittal.revisionNo}
          />
          <FilesCard
            key={submittal.revisionId}
            projectId={projectId}
            submittal={submittal}
            shownId={chosenId}
            onShow={show}
          />
          <SentCard projectId={projectId} submittal={submittal} />
          <DatesCard submittal={submittal} />
          <Card>
            <Heading level={2} className="mb-3 text-lg">
              {t('submittals.details')}
            </Heading>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {details.map(([term, value, dir]) => (
                <div key={term} className="contents">
                  <dt className="text-sm text-text-muted">{term}</dt>
                  <dd>
                    <bdi dir={dir}>{value}</bdi>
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
                  {revision.id !== submittal.revisionId && (
                    <div className="w-full">
                      <ReadyDocuments
                        projectId={projectId}
                        revisionId={submittal.revisionId}
                        kind={submittal.kind}
                        documents={documentsOf(submittal, revision.id)}
                        revisionNo={revision.revisionNo}
                        onShow={show}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      {answer && (
        <div className="mt-4">
          <StepStrip steps={steps} />
        </div>
      )}
    </MarkupProvider>
  );
}
