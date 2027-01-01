import type { AttachmentResponse, RfiDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { RecordFileList } from '../document-control/record-files';
import { CommandError } from '../submittals/command-error';
import { useAnswerFiles, useRemoveAnswerFile } from './queries';
import { ANSWER_RECORD_TYPE } from './rfi-text';

const RECORD_TYPE = 'rfi';

/** The sketches and photographs of the question. Added while a draft, fixed once it is sent. */
export function RfiFiles({
  projectId,
  rfi,
}: {
  readonly projectId: string;
  readonly rfi: RfiDetail;
}) {
  const { t } = useTranslation('document-control');
  // The server lists `edit` only for a draft of the caller's own company.
  const canAdd = rfi.actions.includes('edit');
  return (
    <Card className="flex flex-col gap-3 print:hidden">
      <Heading level={2} className="text-lg">
        {t('rfi.files')}
      </Heading>
      <RecordFileList
        projectId={projectId}
        record={{ recordType: RECORD_TYPE, recordId: rfi.id }}
        canAdd={canAdd}
      />
      {!canAdd && rfi.state !== 'draft' && (
        <p className="text-sm text-text-muted">{t('rfi.filesFixed')}</p>
      )}
    </Card>
  );
}

/**
 * The files of the answer being prepared. Their place is opened when the person asks for it; they
 * are the answering company's alone until the answer is sent.
 */
export function AnswerFiles({
  projectId,
  rfi,
}: {
  readonly projectId: string;
  readonly rfi: RfiDetail;
}) {
  const { t } = useTranslation('document-control');
  const opened = useAnswerFiles(projectId, rfi.id);
  // Known to the server after a reload; otherwise opened on request.
  const recordId = rfi.answerFilesRecordId ?? opened.data?.id;
  if (!rfi.actions.includes('answer')) return null;
  return (
    <Card className="flex flex-col items-start gap-3 print:hidden">
      <Heading level={2} className="text-lg">
        {t('rfi.answerFiles')}
      </Heading>
      <p className="text-sm text-text-muted">{t('rfi.answerFilesNote')}</p>
      {recordId !== undefined ? (
        <div className="flex w-full flex-col gap-3">
          <RecordFileList
            projectId={projectId}
            record={{ recordType: ANSWER_RECORD_TYPE, recordId }}
            canAdd
            removal={(file) => <Remove projectId={projectId} rfiId={rfi.id} file={file} />}
          />
        </div>
      ) : (
        <Button
          variant="secondary"
          isLoading={opened.isPending}
          onClick={() => {
            opened.mutate();
          }}
        >
          {t('rfi.addAnswerFiles')}
        </Button>
      )}
      {opened.error && <CommandError error={opened.error} />}
    </Card>
  );
}

/** The files that went with a sent answer. */
export function EntryFiles({
  projectId,
  recordId,
}: {
  readonly projectId: string;
  readonly recordId: string;
}) {
  return (
    <RecordFileList
      projectId={projectId}
      record={{ recordType: ANSWER_RECORD_TYPE, recordId }}
      canAdd={false}
    />
  );
}

function Remove({
  projectId,
  rfiId,
  file,
}: {
  readonly projectId: string;
  readonly rfiId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const remove = useRemoveAnswerFile(user, projectId, rfiId);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t('rfi.removeFile', { name: file.filename })}
        isLoading={remove.isPending}
        onClick={() => {
          remove.mutate(file.id);
        }}
      >
        {t('rfi.remove')}
      </Button>
      {remove.error && <CommandError error={remove.error} />}
    </>
  );
}
