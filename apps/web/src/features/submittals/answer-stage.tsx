import type { SubmittalDetail, SubmittalReviewSheet } from '@pm/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { answerOf, documentsOf } from './answer';
import { stampedKind } from './answer-documents';
import { opensFiles, useRevisionFiles } from './file-queries';
import { FileView } from './file-view';

type Ready = SubmittalReviewSheet & { readonly file: NonNullable<SubmittalReviewSheet['file']> };
const isReady = <T extends SubmittalReviewSheet>(entry: T): entry is T & Ready =>
  entry.file !== null;

/**
 * The viewer of the page once there is an answer: the stamped file first, the file as it was sent
 * and the review sheet one click away. Anything else is shown by the usual stage, `children`.
 */
export function AnswerStage({
  projectId,
  submittal,
  chosenId,
  onShow,
  children,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly chosenId: string | undefined;
  readonly onShow: (attachmentId: string) => void;
  readonly children: (fileId: string | undefined) => ReactNode;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const stamped = submittal.stampedFiles.filter(isReady);
  const sheets = submittal.reviewSheets.filter(isReady);
  const answer = answerOf(submittal);
  const answered = documentsOf(submittal, submittal.revisionId).stamped.filter(isReady);
  // A role that opens no file of the record keeps the statement of the usual stage.
  const mayOpen = opensFiles(useRevisionFiles(user, projectId, submittal.revisionId));
  const main = mayOpen ? answered.find((entry) => entry.stepId === answer?.stepId) : undefined;
  const shownId = chosenId ?? main?.file.attachmentId;

  // The decision whose documents the switch offers: that of the file shown, else the answer.
  const of =
    [...stamped, ...sheets].find((entry) => entry.file.attachmentId === shownId) ??
    stamped.find((entry) => entry.sourceAttachmentId === shownId) ??
    main ??
    sheets.find((entry) => entry.stepId === answer?.stepId);
  const sameDecision = (entry: Ready) =>
    entry.stepId === of?.stepId && entry.revisionId === of.revisionId;
  const stamp = stamped.find(sameDecision);
  const sheet = sheets.find(sameDecision);
  const generated = [stamp, sheet].find((entry) => entry?.file.attachmentId === shownId);
  // A file of an earlier revision is not among those of the revision shown.
  const elsewhere =
    of && of.revisionId !== submittal.revisionId && shownId === stamp?.sourceAttachmentId
      ? of.revisionId
      : undefined;

  const choices: { id: string | undefined; label: string; isShown: boolean }[] = [];
  if (stamp) {
    choices.push(
      {
        id: stamp.file.attachmentId,
        label: t(`submittals.answer.document.${stampedKind(submittal.kind)}`),
        isShown: shownId === stamp.file.attachmentId,
      },
      {
        id: stamp.sourceAttachmentId,
        label: t('submittals.answer.asSent'),
        isShown: shownId === stamp.sourceAttachmentId,
      },
    );
  }
  if (sheet) {
    choices.push({
      id: sheet.file.attachmentId,
      label: t('submittals.answer.document.sheet'),
      isShown: shownId === sheet.file.attachmentId,
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {choices.length > 1 && mayOpen && (
        <div
          role="group"
          aria-label={t('submittals.answer.show')}
          className="flex flex-wrap gap-1 self-start rounded-card border border-card-line bg-surface p-1"
        >
          {choices.map((choice) => (
            <Button
              key={choice.id}
              variant="ghost"
              size="sm"
              aria-pressed={choice.isShown}
              className="aria-pressed:bg-accent-soft aria-pressed:text-accent-text"
              onClick={() => {
                if (choice.id !== undefined) onShow(choice.id);
              }}
            >
              {choice.label}
            </Button>
          ))}
          {of && of.revisionId !== submittal.revisionId && (
            <span className="self-center px-2 text-sm text-text-muted">
              {t('submittals.revisionNo', { number: of.revisionNo })}
            </span>
          )}
        </div>
      )}
      {generated ? (
        <Generated
          key={generated.file.attachmentId}
          projectId={projectId}
          file={generated.file}
          isAsked={chosenId !== undefined}
        />
      ) : elsewhere && shownId ? (
        <Earlier projectId={projectId} revisionId={elsewhere} fileId={shownId} />
      ) : (
        children(shownId)
      )}
    </div>
  );
}

/** A generated file. As on the drawing page, a phone draws it when it is asked for. */
function Generated({
  projectId,
  file,
  isAsked,
}: {
  readonly projectId: string;
  readonly file: Ready['file'];
  readonly isAsked: boolean;
}) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [wasAsked, setAsked] = useState(false);
  if (isPhone && !isAsked && !wasAsked) {
    return (
      <Button
        variant="secondary"
        className="w-full"
        onClick={() => {
          setAsked(true);
        }}
      >
        {t('submittals.stage.show', { name: file.filename })}
      </Button>
    );
  }
  return (
    <FileView
      projectId={projectId}
      file={{ id: file.attachmentId, filename: file.filename, contentType: 'application/pdf' }}
    />
  );
}

function Earlier({
  projectId,
  revisionId,
  fileId,
}: {
  readonly projectId: string;
  readonly revisionId: string;
  readonly fileId: string;
}) {
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, revisionId);
  const file = files.data?.find((entry) => entry.id === fileId);
  return file ? <FileView key={file.id} projectId={projectId} file={file} /> : null;
}
