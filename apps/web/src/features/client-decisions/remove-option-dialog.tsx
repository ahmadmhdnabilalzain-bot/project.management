import type { DecisionDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { useBilingual } from './decision-text';
import { useDecisionPart } from './queries';

export function RemoveOptionDialog({
  projectId,
  decision,
  option,
  onClose,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
  readonly option: DecisionDetail['options'][number];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const pick = useBilingual();
  const remove = useDecisionPart(user, projectId, decision);
  const name = pick(option.labelEn, option.labelAr);
  return (
    <Dialog
      isOpen
      title={t('removeOption')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            isLoading={remove.isPending}
            onClick={() => {
              remove.mutate(
                { change: 'removeOption', optionId: option.id },
                { onSuccess: onClose },
              );
            }}
          >
            {t('remove')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {remove.error && <CommandError error={remove.error} />}
        <p>{t('confirmRemoveOption', { name })}</p>
      </div>
    </Dialog>
  );
}
