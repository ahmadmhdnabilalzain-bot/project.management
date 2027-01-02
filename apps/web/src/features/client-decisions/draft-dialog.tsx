import {
  DECISION_CATEGORIES,
  DECISION_DUE_REASONS,
  DECISION_EFFECT_AREAS,
  DECISION_RESPONSE_KINDS,
  type CreateDecisionRequest,
  type DecisionCategory,
  type DecisionDetail,
  type DecisionDueReason,
  type DecisionEffectArea,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError, isOvertaken } from '../submittals/command-error';
import { CheckBox } from './check-box';
import { languageOf } from './decision-text';
import { useDecisionParties, useSaveDecision } from './queries';
import { SaveError } from './save-error';
import { useFormBase } from './use-form-base';

const valuesOf = (decision: DecisionDetail | undefined) => ({
  titleEn: decision?.titleEn ?? '',
  titleAr: decision?.titleAr ?? '',
  category: decision?.category ?? '',
  responseKind: decision?.responseKind ?? 'choice',
  description: decision?.description ?? '',
  addressed: decision?.addressedOrganisationId ?? '',
  affected: decision?.affectedOrganisationId ?? '',
  disciplineCode: decision?.disciplineCode ?? '',
  dueDate: decision?.dueDate ?? '',
  dueReason: decision?.dueReasonCode ?? '',
  effectAreas: decision?.effectAreas ?? ([] as DecisionEffectArea[]),
  lateEffectText: decision?.lateEffectText ?? '',
  hasCostIfLate: decision?.hasCostIfLate ?? false,
  critical: decision?.criticalToHandover ?? false,
});
type Values = ReturnType<typeof valuesOf>;
type Required = 'titleEn' | 'category' | 'addressed' | 'affected' | 'dueDate' | 'dueReason';

/** What the form cannot send. The rest is asked for when the decision goes to the client. */
function missingOf(values: Values): readonly Required[] {
  const needed: Required[] = ['category', 'addressed', 'affected', 'dueDate', 'dueReason'];
  const titled = values.titleEn.trim() !== '' || values.titleAr.trim() !== '';
  return [
    ...(titled ? [] : (['titleEn'] as const)),
    ...needed.filter((field) => values[field] === ''),
  ];
}

const bodyOf = (values: Values): CreateDecisionRequest => {
  const optional = (text: string) => (text.trim() === '' ? null : text.trim());
  const lateEffect = optional(values.lateEffectText);
  return {
    titleEn: optional(values.titleEn),
    titleAr: optional(values.titleAr),
    category: values.category as DecisionCategory,
    responseKind: values.responseKind,
    description: optional(values.description),
    lang: languageOf(`${values.description}${values.titleEn}${values.titleAr}`),
    addressedOrganisationId: values.addressed,
    affectedOrganisationId: values.affected,
    disciplineCode: optional(values.disciplineCode),
    dueDate: values.dueDate,
    dueReasonCode: values.dueReason as DecisionDueReason,
    effectAreas: [...values.effectAreas],
    lateEffectText: lateEffect,
    lateEffectLang: lateEffect === null ? null : languageOf(lateEffect),
    hasCostIfLate: values.hasCostIfLate,
    criticalToHandover: values.critical,
  };
};

/** A new decision, or a change to one. Mounted while open, so it starts from the record. */
export function DraftDialog({
  projectId,
  decision,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly decision?: DecisionDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: DecisionDetail) => void;
}) {
  const { t } = useTranslation(['decisions', 'document-control']);
  const user = useSignedInUser();
  const form = useId();
  const parties = useDecisionParties(user, projectId);
  const save = useSaveDecision(user, projectId);
  const { base, values, setValues, takeLatest } = useFormBase(decision, valuesOf);
  const [missing, setMissing] = useState<readonly Required[]>([]);
  const set = (field: keyof Values) => (event: { target: { value: string } }) => {
    setValues({ ...values, [field]: event.target.value });
  };
  const error = (field: Required) =>
    missing.includes(field) ? t('formError.required') : undefined;
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = missingOf(values);
    setMissing(found);
    if (found.length > 0) return;
    const body = bodyOf(values);
    save.mutate(base ? { decision: base, body } : { decision: undefined, body }, {
      onSuccess: (saved) => {
        onClose();
        onSaved?.(saved);
      },
    });
  };
  const companies = (list: readonly { organisationId: string; name: string }[] | undefined) =>
    (list ?? []).map(({ organisationId, name }) => ({ value: organisationId, label: name }));
  const codes = DISCIPLINES.map((key) => ({
    value: (DISCIPLINE_CODES[key][2] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
    label: t(`document-control:discipline.${key}`),
  }));

  return (
    <Dialog
      isOpen
      title={t(decision ? 'action.edit' : 'new')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            isLoading={save.isPending}
            disabled={save.error !== null && isOvertaken(save.error)}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && (
          <SaveError
            error={save.error}
            onTakeLatest={() => {
              takeLatest();
              save.reset();
            }}
          />
        )}
        {parties.error && <CommandError error={parties.error} />}
        <TextField
          label={t('field.titleEn')}
          dir="auto"
          maxLength={200}
          value={values.titleEn}
          error={error('titleEn')}
          hint={t('field.titleHint')}
          onChange={set('titleEn')}
        />
        <TextField
          label={t('field.titleAr')}
          dir="rtl"
          lang="ar"
          maxLength={200}
          value={values.titleAr}
          onChange={set('titleAr')}
        />
        <Select
          label={t('field.category')}
          required
          placeholder={t('choose')}
          options={DECISION_CATEGORIES.map((key) => ({ value: key, label: t(`category.${key}`) }))}
          value={values.category}
          error={error('category')}
          onChange={set('category')}
        />
        <Select
          label={t('field.responseKind')}
          options={DECISION_RESPONSE_KINDS.map((key) => ({ value: key, label: t(`kind.${key}`) }))}
          value={values.responseKind}
          onChange={set('responseKind')}
        />
        <TextArea
          label={t('field.description')}
          hint={t('noMoney')}
          maxLength={4000}
          rows={4}
          value={values.description}
          onChange={set('description')}
        />
        <Select
          label={t('field.addressed')}
          required
          placeholder={t('choose')}
          options={companies(parties.data?.addressees)}
          value={values.addressed}
          error={error('addressed')}
          onChange={set('addressed')}
        />
        <Select
          label={t('field.affected')}
          required
          placeholder={t('choose')}
          options={companies(parties.data?.affected)}
          value={values.affected}
          error={error('affected')}
          onChange={set('affected')}
        />
        <Select
          label={t('field.discipline')}
          options={[{ value: '', label: t('field.none') }, ...codes]}
          value={values.disciplineCode}
          onChange={set('disciplineCode')}
        />
        <TextField
          label={t('field.dueDate')}
          required
          type="date"
          value={values.dueDate}
          error={error('dueDate')}
          onChange={set('dueDate')}
        />
        <Select
          label={t('field.dueReason')}
          required
          placeholder={t('choose')}
          options={DECISION_DUE_REASONS.map((key) => ({
            value: key,
            label: t(`dueReason.${key}`),
          }))}
          value={values.dueReason}
          error={error('dueReason')}
          onChange={set('dueReason')}
        />
        <fieldset className="flex flex-col">
          <legend className="mb-1 font-medium">{t('field.effects')}</legend>
          {DECISION_EFFECT_AREAS.map((area) => (
            <CheckBox
              key={area}
              label={t(`effect.${area}`)}
              checked={values.effectAreas.includes(area)}
              onChange={(checked) => {
                setValues({
                  ...values,
                  effectAreas: checked
                    ? [...values.effectAreas, area]
                    : values.effectAreas.filter((other) => other !== area),
                });
              }}
            />
          ))}
        </fieldset>
        <TextArea
          label={t('field.lateEffect')}
          hint={t('noMoney')}
          maxLength={4000}
          rows={3}
          value={values.lateEffectText}
          onChange={set('lateEffectText')}
        />
        <CheckBox
          label={t('field.hasCost')}
          checked={values.hasCostIfLate}
          onChange={(hasCostIfLate) => {
            setValues({ ...values, hasCostIfLate });
          }}
        />
        <CheckBox
          label={t('field.critical')}
          checked={values.critical}
          onChange={(critical) => {
            setValues({ ...values, critical });
          }}
        />
      </form>
    </Dialog>
  );
}
