import type { ProCaseItemResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextArea } from '../../components/ui';
import { FormDialog } from './form-dialog';
import type { useCaseChanges } from './pro-case-queries';

/** HR takes a paper off a case and says why; the reason stays in the history of the case. */
export function RemovePaperDialog({
  item,
  typeName,
  changes,
  onClose,
}: {
  readonly item: ProCaseItemResponse;
  readonly typeName: string;
  readonly changes: ReturnType<typeof useCaseChanges>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);
  return (
    <FormDialog
      title={t('cases.removeNamed', { type: typeName })}
      submitLabel={t('cases.confirm')}
      isSaving={changes.remove.isPending}
      error={changes.remove.error}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (reason.trim() === '') return;
        changes.remove.mutate({ itemId: item.id, reason: reason.trim() }, { onSuccess: onClose });
      }}
    >
      <TextArea
        label={t('cases.reason')}
        hint={t('cases.noteHint')}
        required
        maxLength={1000}
        value={reason}
        error={isTried && reason.trim() === '' ? t('required') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
