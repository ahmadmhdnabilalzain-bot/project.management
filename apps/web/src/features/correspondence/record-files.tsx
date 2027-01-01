import type { AttachmentResponse, CorrespondenceDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { RecordFileList } from '../document-control/record-files';
import { CommandError } from '../submittals/command-error';
import { useRemoveFile } from './queries';

const RECORD_TYPE = 'correspondence';

/** The files of one record. Added and removed while a draft, fixed once it is sent. */
export function Files({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: CorrespondenceDetail;
}) {
  const { t } = useTranslation('document-control');
  // The server lists `edit` only for a draft of the caller's own company.
  const canAdd = record.actions.includes('edit');
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} className="text-lg">
        {t('correspondence.files')}
      </Heading>
      <RecordFileList
        projectId={projectId}
        record={{ recordType: RECORD_TYPE, recordId: record.id }}
        canAdd={canAdd}
        {...(canAdd
          ? {
              removal: (file: AttachmentResponse) => (
                <Remove projectId={projectId} recordId={record.id} file={file} />
              ),
            }
          : {})}
      />
      {!canAdd && record.state !== 'draft' && (
        <p className="text-sm text-text-muted">{t('correspondence.filesFixed')}</p>
      )}
    </Card>
  );
}

function Remove({
  projectId,
  recordId,
  file,
}: {
  readonly projectId: string;
  readonly recordId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const remove = useRemoveFile(user, projectId, recordId);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t('correspondence.removeFile', { name: file.filename })}
        isLoading={remove.isPending}
        onClick={() => {
          remove.mutate(file.id);
        }}
      >
        {t('correspondence.remove')}
      </Button>
      {remove.error && <CommandError error={remove.error} />}
    </>
  );
}
