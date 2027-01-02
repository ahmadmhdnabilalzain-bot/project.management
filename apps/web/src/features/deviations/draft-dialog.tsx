import {
  DEVIATION_CATEGORIES,
  DEVIATION_SEVERITIES,
  RAISABLE_DEVIATION_KINDS,
  type DeviationDetail,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../contracts/command-error';
import { useContractRegister } from '../contracts/contract-queries';
import { draftBody, draftErrors, draftValues, type DraftErrors } from './draft-form';
import './locale-types';
import { useSaveDeviation } from './queries';

/** A new finding, or a change to one not yet assessed. Mounted while open. */
export function DraftDialog({
  projectId,
  deviation,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly deviation?: DeviationDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: DeviationDetail) => void;
}) {
  const { t } = useTranslation('deviations');
  const user = useSignedInUser();
  const form = useId();
  const affectsId = useId();
  const register = useContractRegister(user, projectId);
  const save = useSaveDeviation(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(deviation);
  const [values, setValues] = useState(() => draftValues(deviation));
  const [errors, setErrors] = useState<DraftErrors>({});
  const set =
    (field: 'contractId' | 'titleEn' | 'titleAr' | 'description' | 'clause' | 'discipline') =>
    (event: { target: { value: string } }) => {
      setValues({ ...values, [field]: event.target.value });
    };
  const error = (field: keyof DraftErrors) => {
    const found = errors[field];
    return found === undefined ? undefined : t(`formError.${found}`);
  };
  const contracts = (register.contracts ?? []).filter((contract) => contract.kind === 'main');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = draftErrors(values, !base);
    setErrors(found);
    const { category, severity } = values;
    if (Object.keys(found).length > 0 || category === '' || severity === '') return;
    const body = draftBody(values, category, severity);
    const done = {
      onSuccess: (saved: DeviationDetail) => {
        onClose();
        onSaved?.(saved);
      },
    };
    if (base) {
      save.mutate({ deviation: base, body }, done);
      return;
    }
    const sourceKind = RAISABLE_DEVIATION_KINDS.find((kind) => kind === values.sourceKind);
    if (sourceKind === undefined) return;
    save.mutate(
      {
        deviation: undefined,
        body: { ...body, contractId: values.contractId, sourceKind, locationNodeId: null },
      },
      done,
    );
  };

  return (
    <Dialog
      isOpen
      title={t(deviation ? 'action.edit' : 'new')}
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
          <>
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
            <Select
              label={t('column.source')}
              required
              placeholder={t('field.choose')}
              options={RAISABLE_DEVIATION_KINDS.map((kind) => ({
                value: kind,
                label: t(`source.${kind}`),
              }))}
              value={values.sourceKind}
              error={error('sourceKind')}
              onChange={(event) => {
                setValues({ ...values, sourceKind: event.target.value });
              }}
            />
          </>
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
          label={t('field.category')}
          required
          placeholder={t('field.choose')}
          options={DEVIATION_CATEGORIES.map((category) => ({
            value: category,
            label: t(`category.${category}`),
          }))}
          value={values.category}
          error={error('category')}
          onChange={(event) => {
            const category = DEVIATION_CATEGORIES.find((known) => known === event.target.value);
            setValues({ ...values, category: category ?? '' });
          }}
        />
        <Select
          label={t('column.severity')}
          required
          placeholder={t('field.choose')}
          options={DEVIATION_SEVERITIES.map((severity) => ({
            value: severity,
            label: t(`severity.${severity}`),
          }))}
          value={values.severity}
          error={error('severity')}
          onChange={(event) => {
            const severity = DEVIATION_SEVERITIES.find((known) => known === event.target.value);
            setValues({ ...values, severity: severity ?? '' });
          }}
        />
        <TextField
          label={t('field.clause')}
          maxLength={100}
          value={values.clause}
          onChange={set('clause')}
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
