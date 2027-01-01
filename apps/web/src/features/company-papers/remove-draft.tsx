import { useTranslation } from 'react-i18next';
import { FormDialog } from './form-dialog';
import type { Paper, usePaperChanges } from './queries';
import { usePaperWords } from './words';

/** Asks before a draft that was never submitted is removed. */
export function RemoveDraft({
  paper,
  changes,
  onClose,
}: {
  readonly paper: Paper;
  readonly changes: ReturnType<typeof usePaperChanges>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  return (
    <FormDialog
      title={t('paper.removeTitle', { type: words.typeName(paper.documentTypeId) })}
      description={t('paper.removeBody')}
      submitLabel={t('paper.removeConfirm')}
      isSaving={changes.remove.isPending}
      error={changes.remove.error}
      onClose={onClose}
      onSubmit={() => {
        changes.remove.mutate(paper, { onSuccess: onClose });
      }}
    />
  );
}
