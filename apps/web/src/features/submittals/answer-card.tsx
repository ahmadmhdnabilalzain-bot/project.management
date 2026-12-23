import type { SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { documentsOf, type Answer, type DecisionDocuments } from './answer';
import { ReadyDocuments } from './answer-documents';
import { useWatchDocuments } from './document-queries';
import { useRevisionFiles } from './file-queries';
import { isRefusal } from '../document-control/file-access';

/** After this long a document that is still being prepared is late. */
const LATE_AFTER_MS = 5 * 60_000;

const TONES: Record<Answer['outcome'], string> = {
  approved: 'border-positive-line bg-positive-tint text-positive',
  approved_with_comments: 'border-positive-line bg-positive-tint text-positive',
  revise_and_resubmit: 'border-attention-line bg-attention-tint text-attention',
  rejected: 'border-critical-line bg-critical-tint text-critical',
};

/** The answer: the code and its words, who gave it, when and why, and the documents made of it. */
export function AnswerCard({
  projectId,
  submittal,
  answer,
  onShow,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly answer: Answer;
  readonly onShow: (attachmentId: string) => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const user = useSignedInUser();
  const labelId = useId();
  // A role that opens no file of the record is told nothing about its documents.
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const documents = documentsOf(submittal, submittal.revisionId);

  return (
    <section
      aria-labelledby={labelId}
      className="grid gap-x-6 gap-y-4 rounded-card border border-card-line bg-surface px-4 py-4 shadow-elev-1 md:px-6 lg:grid-cols-[minmax(0,1fr)_auto]"
    >
      <div className="flex min-w-0 items-start gap-4">
        {/* A review code is a Latin letter: the Arabic line height would push it off centre. */}
        {answer.outcomeCode && (
          <p
            lang="en"
            className={`grid size-16 shrink-0 place-items-center rounded-card border text-3xl leading-none font-medium ${TONES[answer.outcome]}`}
          >
            <bdi>{answer.outcomeCode}</bdi>
          </p>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <p id={labelId} className="text-sm text-text-muted">
            {t('submittals.answer.label', { number: submittal.revisionNo })}
          </p>
          <Heading level={2} className="text-xl font-medium text-ink">
            {t(`submittals.outcome.${answer.outcome}`)}
          </Heading>
          <p className="text-sm text-text-muted">
            <bdi>{answer.organisationName}</bdi>
            {answer.decidedAt && <> · {format.date(new Date(answer.decidedAt))}</>}
          </p>
          {submittal.state === 'in_review' && (
            <p className="text-sm font-medium">{t('submittals.answer.moreOpen')}</p>
          )}
          {answer.comment && (
            <p dir="auto" className="mt-1 max-w-prose whitespace-pre-wrap break-words">
              {answer.comment}
            </p>
          )}
        </div>
      </div>
      {!isRefusal(files.error) && documents.sheets.length + documents.stamped.length > 0 && (
        <div className="flex flex-col justify-center gap-3 border-divider max-lg:border-t max-lg:pt-4 lg:min-w-80 lg:border-s lg:ps-6">
          <Unready
            projectId={projectId}
            submittalId={submittal.id}
            decidedAt={answer.decidedAt}
            documents={documents}
          />
          <ReadyDocuments
            projectId={projectId}
            revisionId={submittal.revisionId}
            kind={submittal.kind}
            documents={documents}
            onShow={onShow}
          />
        </div>
      )}
    </section>
  );
}

/** Documents that are not there yet: still being made, late, or given up. */
function Unready({
  projectId,
  submittalId,
  decidedAt,
  documents,
}: {
  readonly projectId: string;
  readonly submittalId: string;
  readonly decidedAt: string | null;
  readonly documents: DecisionDocuments;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const states = [...documents.sheets, ...documents.stamped].map((entry) => entry.state);
  const isPreparing = states.includes('preparing');
  const watch = useWatchDocuments(user, projectId, submittalId, isPreparing);
  const isLate =
    watch.hasStopped ||
    (decidedAt !== null && watch.now - new Date(decidedAt).getTime() > LATE_AFTER_MS);

  return (
    <>
      {states.includes('failed') && (
        <div className="rounded-control border border-critical-line bg-critical-tint px-3 py-2 text-sm">
          <p className="font-medium text-critical">{t('submittals.answer.failed')}</p>
          <p>{t('submittals.answer.failedBody')}</p>
        </div>
      )}
      {isPreparing && (
        <div role="status" className="flex flex-col items-start gap-2 text-sm">
          <p className="font-medium">{t('submittals.answer.preparing')}</p>
          <p className="max-w-72 text-text-muted">
            {t(isLate ? 'submittals.answer.late' : 'submittals.answer.preparingBody')}
          </p>
          {isLate && (
            <Button variant="secondary" size="sm" onClick={watch.checkNow}>
              {t('submittals.answer.checkNow')}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
