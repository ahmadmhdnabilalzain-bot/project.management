import type { DrawingDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useIssueForConstruction } from './add-queries';

/** Asks before a design drawing becomes a contract drawing: there is no way back. */
export function ConstructionIssueDialog({
  projectId,
  drawing,
  onClose,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const issue = useIssueForConstruction(useSignedInUser(), projectId, drawing);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('construction.title')}
      description={t('construction.follows')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('revise.cancel')}
          </Button>
          <Button
            isLoading={issue.isPending}
            onClick={() => {
              issue.mutate(undefined, { onSuccess: onClose });
            }}
          >
            {t('construction.confirm')}
          </Button>
        </>
      }
    >
      {issue.error && <ErrorState title={t('construction.failed')} error={issue.error} />}
    </Dialog>
  );
}
