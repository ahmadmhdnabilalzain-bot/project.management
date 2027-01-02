import type { SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { documentsOf, stepsToAsk, type Answer, type DecisionDocuments } from './answer';
import { ReadyDocuments } from './answer-documents';
import { useAskDocumentsAgain, useWatchDocuments } from './document-queries';
import { opensFiles, useRevisionFiles } from './file-queries';
import { NotInFile } from './not-in-file';
import { PrintButton } from './send/print-button';
import { SendButton } from './send/send-button';

/** For this many quick looks after asking again, a failed document counts as being prepared. */
const PICK_UP_ASKS = 5;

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
  const mayOpen = opensFiles(useRevisionFiles(user, projectId, submittal.revisionId));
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
      {mayOpen && documents.sheets.length + documents.stamped.length > 0 && (
        <div className="flex flex-col justify-center gap-3 border-divider max-lg:border-t max-lg:pt-4 lg:min-w-80 lg:border-s lg:ps-6">
          <Unready projectId={projectId} submittalId={submittal.id} documents={documents} />
          <ReadyDocuments
            projectId={projectId}
            revisionId={submittal.revisionId}
            kind={submittal.kind}
            documents={documents}
            onShow={onShow}
          />
          {documents.stamped
            .filter((entry) => entry.stepId === answer.stepId && entry.file !== null)
            .map((entry) => (
              <NotInFile key={entry.sourceAttachmentId} stamped={entry} onShow={onShow} />
            ))}
          <SendButton projectId={projectId} submittal={submittal} />
          <PrintButton projectId={projectId} submittal={submittal} />
        </div>
      )}
    </section>
  );
}

/** Documents that are not there yet: still being made, late, or given up. */
function Unready({
  projectId,
  submittalId,
  documents,
}: {
  readonly projectId: string;
  readonly submittalId: string;
  readonly documents: DecisionDocuments;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const ask = useAskDocumentsAgain(user, projectId, submittalId);
  const all = [...documents.sheets, ...documents.stamped];
  const hasFailed = all.some((entry) => entry.state === 'failed');
  const isBeingMade = all.some((entry) => entry.state === 'preparing');
  // Asked for, and the worker may not have taken it up yet: the record still says "failed".
  const hasAsked = (ask.data ?? 0) > 0;
  const watch = useWatchDocuments(user, projectId, submittalId, isBeingMade || hasAsked);
  const isPickingUp = hasAsked && hasFailed && watch.asks < PICK_UP_ASKS;
  const isPreparing = isBeingMade || isPickingUp;
  const isLate = all.some((entry) => entry.isLate === true) || (isBeingMade && watch.hasStopped);
  const toAsk = isPickingUp ? [] : stepsToAsk(documents);

  return (
    <>
      {hasFailed && !isPickingUp && (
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
      {toAsk.length > 0 && (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          isLoading={ask.isPending}
          onClick={() => {
            ask.mutate(toAsk, { onSuccess: watch.restart });
          }}
        >
          {t('submittals.answer.askAgain')}
        </Button>
      )}
      {ask.data === 0 && (
        <p role="status" className="max-w-72 text-sm text-text-muted">
          {t('submittals.answer.askedNothing')}
        </p>
      )}
      {ask.error && (
        <p role="alert" className="max-w-72 text-sm text-critical">
          {t(whyNotAsked(ask.error))}
        </p>
      )}
    </>
  );
}

function whyNotAsked(error: Error) {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 422) return 'submittals.answer.askTooOften';
  return status === 404 ? 'submittals.answer.askGone' : 'submittals.answer.askFailed';
}
