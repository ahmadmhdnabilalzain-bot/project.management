import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { FormDialog } from './form-dialog';
import { PaperFields, usePaperFields } from './paper-fields';
import type { Paper, PaperOwner, usePaperChanges } from './queries';
import { usePaperWords } from './words';

export type PaperRequest = { readonly renews: Paper } | { readonly adds: true };

/** Adds a paper, or renews one: the dates and the numbers printed on it. */
export function PaperDialog({
  owner,
  request,
  changes,
  companyOrganisationId,
  onClose,
}: {
  readonly owner: PaperOwner;
  readonly request: PaperRequest;
  readonly changes: ReturnType<typeof usePaperChanges>;
  /** For a company paper: whose it is. */
  readonly companyOrganisationId?: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  const renewed = 'renews' in request ? request.renews : undefined;
  const isCompany = owner === 'company';
  const [typeId, setTypeId] = useState(renewed?.documentTypeId ?? '');
  const type = words.types.find((each) => each.id === typeId);
  const fields = usePaperFields(isCompany, type, renewed);
  const [isMissing, setMissing] = useState(false);
  const action = renewed ? changes.renew : changes.add;

  const save = () => {
    if (typeId === '' || fields.isIncomplete) {
      setMissing(true);
      return;
    }
    const done = { onSuccess: onClose };
    if (renewed) changes.renew.mutate({ paper: renewed, body: fields.body() }, done);
    else {
      changes.add.mutate(
        {
          documentTypeId: typeId,
          ...(isCompany ? { companyOrganisationId } : {}),
          ...fields.body(),
        },
        done,
      );
    }
  };

  return (
    <FormDialog
      title={
        renewed
          ? t('paper.renewTitle', { type: words.typeName(typeId) })
          : t(isCompany ? 'company.add' : 'person.add')
      }
      description={t('paper.noScan')}
      submitLabel={t('paper.save')}
      isSaving={action.isPending}
      error={action.error}
      onSubmit={save}
      onClose={onClose}
    >
      {!renewed && (
        <Select
          label={t('paper.type')}
          required
          placeholder={t('paper.chooseType')}
          value={typeId}
          error={isMissing && typeId === '' ? t('required') : undefined}
          options={words.types
            // What is held elsewhere takes no paper here.
            .filter(
              (each) =>
                each.active &&
                each.subjectKind === (isCompany ? 'company' : 'person') &&
                (isCompany ? each.expirySource !== 'external' : each.expirySource === 'own'),
            )
            .map((each) => ({ value: each.id, label: words.named(each) }))}
          onChange={(event) => {
            setTypeId(event.target.value);
          }}
        />
      )}
      <PaperFields fields={fields} isMissing={isMissing} />
    </FormDialog>
  );
}
