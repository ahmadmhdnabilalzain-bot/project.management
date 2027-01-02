import { PTW_FILE_ROLES, type PermitDetail, type PtwFileRole } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, buttonStyles, Card, ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import type { PermitCommand } from './permit-commands';
import { usePermitFiles } from './permit-files';

/** The documents of the request, and which of them is which. */
export function Documents({
  permit,
  projectId,
  canChange,
  isBusy,
  onRun,
}: {
  readonly permit: PermitDetail;
  readonly projectId: string;
  readonly canChange: boolean;
  readonly isBusy: boolean;
  readonly onRun: (command: PermitCommand) => void;
}) {
  const { t } = useTranslation('hse');
  const user = useSignedInUser();
  const { list, upload, download, isSending } = usePermitFiles(user, projectId, permit.id);
  const inputId = useId();
  const roleOf = (attachmentId: string): PtwFileRole | undefined =>
    PTW_FILE_ROLES.find((role) => permit.files[role] === attachmentId);

  return (
    <Card title={t('permit.documents')}>
      <ul>
        {(list.data ?? []).map((file) => (
          <li key={file.id} className="border-b border-divider py-2 last:border-b-0">
            <p className="break-all">
              <bdi>{file.filename}</bdi>
            </p>
            {file.status !== 'clean' && (
              <p className="text-sm text-text-muted">
                {t(file.status === 'quarantined' ? 'permit.checking' : 'permit.fileRefused')}
              </p>
            )}
            {file.status === 'clean' && (
              <Button
                variant="secondary"
                disabled={download.isPending}
                onClick={() => {
                  download.mutate(file.id);
                }}
              >
                {t('permit.openFile', { name: file.filename })}
              </Button>
            )}
            {file.status === 'clean' && !canChange && roleOf(file.id) !== undefined && (
              <p className="text-sm text-text-muted">
                {t(`permit.fileRole.${roleOf(file.id) ?? 'rams'}`)}
              </p>
            )}
            {file.status === 'clean' && canChange && (
              <Select
                label={t('permit.usedAs', { name: file.filename })}
                value={roleOf(file.id) ?? ''}
                placeholder={t('permit.notUsed')}
                disabled={isBusy}
                options={PTW_FILE_ROLES.map((role) => ({
                  value: role,
                  label: t(`permit.fileRole.${role}`),
                }))}
                onChange={(event) => {
                  const next = PTW_FILE_ROLES.find((role) => role === event.target.value);
                  const before = roleOf(file.id);
                  onRun({
                    kind: 'files',
                    files: {
                      ...(before === undefined ? {} : { [before]: null }),
                      ...(next === undefined ? {} : { [next]: file.id }),
                    },
                  });
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {list.error && (
        <ErrorState title={t('permit.filesFailed')} error={list.error} headingLevel={3} />
      )}
      {list.data?.length === 0 && <p className="text-text-muted">{t('permit.noDocuments')}</p>}
      {download.error && (
        <ErrorState title={t('permit.filesFailed')} error={download.error} headingLevel={3} />
      )}
      {upload.error && (
        <ErrorState title={t('permit.uploadFailed')} error={upload.error} headingLevel={3} />
      )}
      {canChange && (
        <>
          {/* The browser words its own file control in its own language, so it is drawn here. */}
          <input
            id={inputId}
            type="file"
            accept=".pdf,image/jpeg,image/png"
            disabled={isSending}
            className="peer sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
          <label
            htmlFor={inputId}
            className={`${buttonStyles('secondary')} mt-2 cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus)`}
          >
            {t(isSending ? 'permit.sendingFile' : 'permit.addFile')}
          </label>
        </>
      )}
    </Card>
  );
}
