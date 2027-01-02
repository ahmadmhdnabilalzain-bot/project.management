import type { AttachmentStatus } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  type BadgeTone,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Skeleton,
} from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSaveAttachment } from '../submittals/document-queries';
import { useActionFiles, useAddActionFile } from './actions-queries';
import { CommandError } from './command-error';

const TONE: Readonly<Record<AttachmentStatus, BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

/** The evidence: the company asked adds it while the action is with it, everyone given it reads. */
export function ActionFiles({
  projectId,
  actionId,
  mayAdd,
}: {
  readonly projectId: string;
  readonly actionId: string;
  readonly mayAdd: boolean;
}) {
  const { t } = useTranslation('meetings');
  const user = useSignedInUser();
  const files = useActionFiles(user, projectId, actionId);
  const add = useAddActionFile(user, projectId, actionId);
  const save = useSaveAttachment(projectId);
  const inputId = useId();

  return (
    <Card title={t('files.title')}>
      {files.data === undefined && !files.error && <Skeleton />}
      {files.data === undefined && files.error && (
        <ErrorState
          title={t('files.failed')}
          error={files.error}
          onRetry={() => void files.refetch()}
        />
      )}
      {files.data?.length === 0 && <p className="text-text-muted">{t('files.none')}</p>}
      <ul>
        {files.data?.map((file) => (
          <li
            key={file.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-divider py-2 last:border-b-0"
          >
            <bdi className="min-w-0 break-all">{file.filename}</bdi>
            {file.status === 'clean' ? (
              <Button
                variant="ghost"
                onClick={() => {
                  save.mutate(file.id);
                }}
              >
                {t('files.open')}
              </Button>
            ) : (
              <Badge tone={TONE[file.status]}>{t(`files.status.${file.status}`)}</Badge>
            )}
          </li>
        ))}
      </ul>
      {mayAdd && files.data !== undefined && (
        <div className="mt-3 flex flex-col items-start gap-1">
          {/* The browser words its own file control in its own language, so it is drawn here. */}
          <input
            id={inputId}
            type="file"
            disabled={add.isPending}
            className="peer sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) add.mutate(file);
            }}
          />
          <label
            htmlFor={inputId}
            className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus) peer-disabled:opacity-60`}
          >
            {t('files.add')}
          </label>
          <p role="status" className="text-sm text-text-muted">
            {add.isPending ? t('files.sending') : ''}
          </p>
        </div>
      )}
      {(add.error ?? save.error) && <CommandError error={add.error ?? save.error} />}
    </Card>
  );
}
