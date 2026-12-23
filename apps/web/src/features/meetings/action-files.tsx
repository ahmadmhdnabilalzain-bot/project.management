import { useTranslation } from 'react-i18next';
import { Button, Card, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSaveAttachment } from '../submittals/document-queries';
import { useActionFiles, useAddActionFile } from './actions-queries';
import { CommandError } from './command-error';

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

  return (
    <Card title={t('files.title')}>
      {files.data === undefined && !files.error && <Skeleton />}
      {files.error && <CommandError error={files.error} />}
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
              <span className="text-sm text-text-muted">{t('files.checking')}</span>
            )}
          </li>
        ))}
      </ul>
      {mayAdd && (
        <label className="mt-3 flex flex-col gap-1">
          <span className="font-medium">{t('files.add')}</span>
          <input
            type="file"
            disabled={add.isPending}
            className="min-h-11 py-2"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) add.mutate(file);
            }}
          />
          <span role="status" className="text-sm text-text-muted">
            {add.isPending ? t('files.sending') : ''}
          </span>
        </label>
      )}
      {(add.error ?? save.error) && <CommandError error={add.error ?? save.error} />}
    </Card>
  );
}
