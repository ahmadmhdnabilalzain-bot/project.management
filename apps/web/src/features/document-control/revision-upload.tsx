import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { Checkbox } from '../meetings/checkbox';
import { addFiles, groupFiles } from './drawing-files';
import { ChosenFiles, FilePicker } from './file-picker';
import { JobStatus } from './job-status';
import { NO_SHEET_FIELDS, SheetFieldInputs } from './sheet-fields';
import { useUploadDrawings, type UploadJob } from './use-upload-drawings';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';
/** The suitability code of a revision issued for tender. */
const ISSUED_FOR_TENDER = 'IFT';

/**
 * The files of one revision of a drawing that exists: a new revision, or the one that has not been
 * sent yet.
 */
export function RevisionUpload({
  projectId,
  drawing,
  revision,
  acceptsDxf,
  onDone,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  /** Left out: start the next revision. */
  readonly revision?: DrawingRevision;
  readonly acceptsDxf: boolean;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const { states, sent, isDone, isRunning, upload } = useUploadDrawings(user, projectId);
  const [reason, setReason] = useState('');
  const [files, setFiles] = useState<readonly File[]>([]);
  const [isTried, setTried] = useState(false);
  const [isForTender, setForTender] = useState(false);
  const [sheet, setSheet] = useState(NO_SHEET_FIELDS);
  const { groups, refused } = groupFiles(files, acceptsDxf);
  // Every accepted file is of this drawing, whatever it is called: the DXF goes first.
  const chosen = groups.flatMap((group) => group.files);
  const ordered = [
    ...chosen.filter((file) => /\.dxf$/i.test(file.name)),
    ...chosen.filter((file) => !/\.dxf$/i.test(file.name)),
  ];
  const job: UploadJob = {
    id: revision?.id ?? 'next',
    title: drawing.ref,
    files: ordered,
    sheet,
    drawingId: drawing.id,
    ...(revision ? { revisionId: revision.id } : {}),
  };
  // Uploaded, unless a file was chosen since.
  const state = states[job.id]?.state === 'done' && !isDone(job) ? undefined : states[job.id];
  const remove = (gone: File) => {
    setFiles((current) => current.filter((file) => file !== gone));
  };
  const isReasonMissing = !revision && reason.trim() === '';

  const send = () => {
    setTried(true);
    if (ordered.length === 0 || isReasonMissing || isRunning) return;
    void upload([job], {
      reasonForIssue: reason.trim(),
      ...(isForTender ? { statusCode: ISSUED_FOR_TENDER } : {}),
    });
  };

  return (
    <Card>
      <form
        noValidate
        className="flex flex-col items-start gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {!revision && (
          <>
            {drawing.currentRevision && (
              <p>{t('revise.replaces', { code: drawing.currentRevision.code })}</p>
            )}
            <p className="text-sm text-text-muted">{t('revise.recipientsLater')}</p>
            <TextField
              label={t('add.reason')}
              className="w-full max-w-xl"
              value={reason}
              error={isTried && isReasonMissing ? t('add.needed') : undefined}
              disabled={isRunning}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <SheetFieldInputs value={sheet} isDisabled={isRunning} onChange={setSheet} />
            {/* The server says where a tender issue is possible. */}
            {drawing.actions.includes('issue-for-tender') && (
              <Checkbox
                label={t('revise.forTender')}
                isChecked={isForTender}
                onChange={setForTender}
              />
            )}
          </>
        )}
        <FilePicker
          acceptsDxf={acceptsDxf}
          refused={refused}
          isDisabled={isRunning}
          onChoose={(more) => {
            setFiles((current) => addFiles(current, more));
          }}
          onRemove={remove}
        />
        {ordered.length > 0 && (
          <ChosenFiles files={ordered} sent={sent} isDisabled={isRunning} onRemove={remove} />
        )}
        {isTried && ordered.length === 0 && (
          <p role="alert" className="text-sm text-critical">
            {t('revise.fileNeeded')}
          </p>
        )}
        <JobStatus projectId={projectId} state={state} onRetry={send} />
        <div className="flex gap-2">
          {state?.state === 'done' ? (
            <Button
              onClick={() => {
                void navigate({
                  to: DRAWING_PATH,
                  params: { projectId, drawingId: drawing.id },
                  search: { rev: state.revisionId },
                });
                onDone();
              }}
            >
              {t('revise.show')}
            </Button>
          ) : (
            <>
              <Button type="submit" isLoading={isRunning}>
                {t('revise.upload')}
              </Button>
              <Button variant="ghost" aria-disabled={isRunning} onClick={onDone}>
                {t('revise.cancel')}
              </Button>
            </>
          )}
        </div>
      </form>
    </Card>
  );
}
