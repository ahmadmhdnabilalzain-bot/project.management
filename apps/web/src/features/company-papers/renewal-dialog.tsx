import type { ProCaseItemResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from './form-dialog';
import { PaperFields, usePaperFields } from './paper-fields';
import type { useCaseChanges } from './pro-case-queries';
import { useTypeWords } from './words';

/** The renewed paper the PRO received: its numbers and dates, saved as a draft for HR. */
export function RenewalDialog({
  subject,
  isCompany,
  changes,
  onClose,
}: {
  readonly subject: ProCaseItemResponse;
  readonly isCompany: boolean;
  readonly changes: ReturnType<typeof useCaseChanges>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = useTypeWords();
  const type = words.types.find((each) => each.code === subject.typeCode);
  const fields = usePaperFields(isCompany, type);
  const [isMissing, setMissing] = useState(false);
  return (
    <FormDialog
      title={t('cases.uploadTitle', { type: words.named(type) })}
      description={t('cases.uploadBody')}
      submitLabel={t('cases.uploadSave')}
      isSaving={changes.renew.isPending}
      isBlocked={type === undefined}
      error={changes.renew.error ?? words.typesQuery.error}
      onClose={onClose}
      onSubmit={() => {
        if (fields.isIncomplete) {
          setMissing(true);
          return;
        }
        changes.renew.mutate({ itemId: subject.id, body: fields.body() }, { onSuccess: onClose });
      }}
    >
      <PaperFields fields={fields} isMissing={isMissing} />
    </FormDialog>
  );
}
