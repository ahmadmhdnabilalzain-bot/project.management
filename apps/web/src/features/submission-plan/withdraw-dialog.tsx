import type { SubmissionPlanItem } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { useWithdrawItem } from './queries';

export function WithdrawDialog({
  projectId,
  item,
  onClose,
}: {
  readonly projectId: string;
  readonly item: SubmissionPlanItem;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useTranslation('document-control');
  const user = useSignedInUser();
  const withdraw = useWithdrawItem(user, projectId);

  return (
    <Dialog
      isOpen
      title={t('submissionPlan.withdraw')}
      description={t('submissionPlan.withdrawBody', {
        title: i18n.language === 'ar' ? item.titleAr : item.titleEn,
      })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button
            isLoading={withdraw.isPending}
            onClick={() => {
              withdraw.mutate(item, { onSuccess: onClose });
            }}
          >
            {t('submissionPlan.withdraw')}
          </Button>
        </>
      }
    >
      {withdraw.error && <CommandError error={withdraw.error} />}
    </Dialog>
  );
}
