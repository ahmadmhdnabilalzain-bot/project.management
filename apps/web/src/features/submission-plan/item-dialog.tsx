import { SUBMITTAL_KINDS, type SubmissionPlanItem, type SubmittalKind } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { bodyOf, errorsOf, valuesOf, type ItemErrors, type ItemValues } from './item-form';
import { usePlanChoices, useSaveItem, useSubmittalsOfKind } from './queries';

/** A new row, or a change to one. Mounted while open, so it starts from the row. */
export function ItemDialog({
  projectId,
  item,
  onClose,
}: {
  readonly projectId: string;
  readonly item?: SubmissionPlanItem;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const choices = usePlanChoices(user, projectId);
  const save = useSaveItem(user, projectId);
  // The row this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(item);
  const [values, setValues] = useState(() => valuesOf(item));
  const [errors, setErrors] = useState<ItemErrors>({});
  const companies = (choices.data?.subcontractors ?? []).map(({ organisationId, name }) => ({
    value: organisationId,
    label: name,
  }));
  // A company that has since left the project stays chosen on the row that named it.
  const left =
    base?.subcontractorOrgId != null &&
    !companies.some((company) => company.value === base.subcontractorOrgId)
      ? [{ value: base.subcontractorOrgId, label: base.subcontractorName ?? '' }]
      : [];
  const set = (field: keyof ItemValues) => (event: { target: { value: string } }) => {
    // A submittal of another kind cannot carry the row out.
    const cleared = field === 'kind' ? { submittalId: '' } : {};
    setValues({ ...values, ...cleared, [field]: event.target.value });
  };
  const error = (field: keyof ItemValues) => {
    const found = errors[field];
    return found === undefined ? undefined : t(`submissionPlan.formError.${found}`);
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = errorsOf(values);
    setErrors(found);
    const { kind } = values;
    if (kind === '' || Object.keys(found).length > 0) return;
    const { submittalId, ...row } = bodyOf({ ...values, kind });
    save.mutate(
      base ? { item: base, body: { ...row, submittalId } } : { item: undefined, body: row },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(base ? 'submissionPlan.change' : 'submissionPlan.add')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {choices.error && <CommandError error={choices.error} />}
        <Select
          label={t('submissionPlan.field.kind')}
          required
          placeholder={t('submissionPlan.field.choose')}
          options={SUBMITTAL_KINDS.map((kind) => ({
            value: kind,
            label: t(`submittals.kind.${kind}`),
          }))}
          value={values.kind}
          error={error('kind')}
          onChange={set('kind')}
        />
        <TextField
          label={t('submissionPlan.field.titleEn')}
          required
          dir="ltr"
          maxLength={300}
          value={values.titleEn}
          error={error('titleEn')}
          onChange={set('titleEn')}
        />
        <TextField
          label={t('submissionPlan.field.titleAr')}
          required
          dir="rtl"
          lang="ar"
          maxLength={300}
          value={values.titleAr}
          error={error('titleAr')}
          onChange={set('titleAr')}
        />
        <Select
          label={t('submissionPlan.field.system')}
          options={[
            { value: '', label: t('submissionPlan.field.none') },
            ...(choices.data?.systems ?? []).map(({ id, code }) => ({ value: id, label: code })),
          ]}
          value={values.systemId}
          onChange={set('systemId')}
        />
        <Select
          label={t('submissionPlan.field.subcontractor')}
          options={[{ value: '', label: t('submissionPlan.field.none') }, ...companies, ...left]}
          value={values.subcontractorOrgId}
          onChange={set('subcontractorOrgId')}
        />
        <TextField
          label={t('submissionPlan.field.planned')}
          required
          type="date"
          value={values.plannedSubmitDate}
          error={error('plannedSubmitDate')}
          onChange={set('plannedSubmitDate')}
        />
        <TextField
          label={t('submissionPlan.field.requiredOnSite')}
          type="date"
          value={values.requiredOnSiteDate}
          onChange={set('requiredOnSiteDate')}
        />
        <TextField
          label={t('submissionPlan.field.leadTime')}
          inputMode="numeric"
          value={values.leadTimeDays}
          error={error('leadTimeDays')}
          onChange={set('leadTimeDays')}
        />
        <TextField
          label={t('submissionPlan.field.reviewDays')}
          hint={t('submissionPlan.field.reviewHint')}
          inputMode="numeric"
          value={values.reviewDays}
          error={error('reviewDays')}
          onChange={set('reviewDays')}
        />
        {base && values.kind !== '' && (
          <SubmittalField
            projectId={projectId}
            kind={values.kind}
            value={values.submittalId}
            onChange={set('submittalId')}
          />
        )}
      </form>
    </Dialog>
  );
}

/** The submittal that carries the row out. */
function SubmittalField({
  projectId,
  kind,
  value,
  onChange,
}: {
  readonly projectId: string;
  readonly kind: SubmittalKind;
  readonly value: string;
  readonly onChange: (event: { target: { value: string } }) => void;
}) {
  const { t, i18n } = useTranslation('document-control');
  const user = useSignedInUser();
  const submittals = useSubmittalsOfKind(user, projectId, kind);
  const options = (submittals.data?.data ?? []).map((row) => {
    const title = (i18n.language === 'ar' ? row.titleAr : row.titleEn) ?? row.titleEn;
    const label = [row.ref ?? t('submissionPlan.field.draft'), title].filter(Boolean).join(' · ');
    return { value: row.id, label };
  });
  // A linked submittal older than the list stays chosen.
  const isListed = value === '' || options.some((option) => option.value === value);

  return (
    <>
      {submittals.error && <CommandError error={submittals.error} />}
      <Select
        label={t('submissionPlan.field.submittal')}
        options={[
          { value: '', label: t('submissionPlan.field.none') },
          ...options,
          ...(isListed ? [] : [{ value, label: t('submissionPlan.field.linked') }]),
        ]}
        value={value}
        onChange={onChange}
      />
    </>
  );
}
