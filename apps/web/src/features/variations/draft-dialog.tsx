import { VARIATION_CAUSES, type VariationDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../contracts/command-error';
import { useContractRegister } from '../contracts/contract-queries';
import { draftBody, draftErrors, draftValues, type DraftErrors } from './draft-form';
import './locale-types';
import { useSaveVariation } from './queries';

/** A new variation, or a change to a draft. Mounted while open, so it starts from the record. */
export function DraftDialog({
  projectId,
  variation,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly variation?: VariationDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: VariationDetail) => void;
}) {
  const { t } = useTranslation('variations');
  const user = useSignedInUser();
  const form = useId();
  const affectsId = useId();
  const register = useContractRegister(user, projectId);
  const save = useSaveVariation(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(variation);
  const [values, setValues] = useState(() => draftValues(variation));
  const [errors, setErrors] = useState<DraftErrors>({});
  const set =
    (field: 'titleEn' | 'titleAr' | 'description' | 'days' | 'discipline' | 'contractId') =>
    (event: { target: { value: string } }) => {
      setValues({ ...values, [field]: event.target.value });
    };
  const error = (field: keyof DraftErrors) => {
    const found = errors[field];
    return found === undefined ? undefined : t(`formError.${found as 'required'}`);
  };
  // A variation is raised under a main contract. The server refuses one that is not the caller's.
  const contracts = (register.contracts ?? []).filter((contract) => contract.kind === 'main');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = draftErrors(values);
    setErrors(found);
    if (Object.keys(found).length > 0 || values.cause === '') return;
    const body = draftBody(values, values.cause);
    save.mutate(
      base
        ? { variation: base, body }
        : {
            variation: undefined,
            body: { ...body, contractId: values.contractId, locationNodeId: null },
          },
      {
        onSuccess: (saved) => {
          onClose();
          onSaved?.(saved);
        },
      },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(variation ? 'action.edit' : 'new')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {register.error && <CommandError error={register.error} />}
        {!base && (
          <Select
            label={t('field.contract')}
            required
            placeholder={t('field.choose')}
            options={contracts.map((contract) => ({
              value: contract.id,
              label: contract.reference,
            }))}
            value={values.contractId}
            error={error('contractId')}
            onChange={set('contractId')}
          />
        )}
        <TextField
          label={t('field.titleEn')}
          dir="ltr"
          maxLength={200}
          value={values.titleEn}
          error={error('titleEn')}
          onChange={set('titleEn')}
        />
        <TextField
          label={t('field.titleAr')}
          dir="rtl"
          maxLength={200}
          value={values.titleAr}
          onChange={set('titleAr')}
        />
        <Select
          label={t('field.cause')}
          required
          placeholder={t('field.choose')}
          options={VARIATION_CAUSES.map((cause) => ({ value: cause, label: t(`cause.${cause}`) }))}
          value={values.cause}
          error={error('cause')}
          onChange={(event) => {
            const cause = VARIATION_CAUSES.find((known) => known === event.target.value) ?? '';
            setValues({ ...values, cause });
          }}
        />
        <TextArea
          label={t('field.description')}
          hint={t('noMoney')}
          rows={5}
          maxLength={4000}
          value={values.description}
          onChange={set('description')}
        />
        <TextField
          label={t('field.days')}
          inputMode="numeric"
          value={values.days}
          error={error('days')}
          onChange={set('days')}
        />
        <TextField
          label={t('field.discipline')}
          dir="ltr"
          maxLength={32}
          value={values.discipline}
          error={error('discipline')}
          onChange={set('discipline')}
        />
        <label htmlFor={affectsId} className="flex min-h-11 items-center gap-2">
          <input
            id={affectsId}
            type="checkbox"
            className="size-5 accent-accent"
            checked={values.affects}
            onChange={(event) => {
              setValues({ ...values, affects: event.target.checked });
            }}
          />
          {t('field.affects')}
        </label>
      </form>
    </Dialog>
  );
}
