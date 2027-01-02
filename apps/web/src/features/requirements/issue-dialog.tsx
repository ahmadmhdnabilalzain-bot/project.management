import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { SYSTEM_PATH } from './paths';
import { useIssue } from './queries';

/** Publishing cannot be undone, so it is said first; a change to issued requirements says why. */
export function IssueDialog({
  projectId,
  systemCode,
  isChange,
  onClose,
}: {
  readonly projectId: string;
  readonly systemCode: string;
  readonly isChange: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const form = useId();
  const issue = useIssue(user, projectId, systemCode);
  const [reason, setReason] = useState('');
  const [isMissing, setMissing] = useState(false);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const missing = isChange && reason.trim() === '';
    setMissing(missing);
    if (missing) return;
    issue.mutate(isChange ? { reason: reason.trim() } : {}, {
      onSuccess: (revision) => {
        void navigate({
          to: SYSTEM_PATH,
          params: { projectId, systemId: revision.systemId },
          ignoreBlocker: true,
        });
      },
    });
  };

  return (
    <Dialog
      isOpen
      title={t('requirements.issue.open')}
      description={t('requirements.issue.final')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={issue.isPending}>
            {t('requirements.issue.confirm')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {issue.error && <CommandError error={issue.error} />}
        {isChange && (
          <TextArea
            label={t('requirements.issue.reason')}
            required
            rows={3}
            maxLength={500}
            value={reason}
            error={isMissing ? t('requirements.error.required') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        )}
      </form>
    </Dialog>
  );
}
