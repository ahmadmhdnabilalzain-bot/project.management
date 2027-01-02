import {
  MATERIAL_LIMITS,
  materialRequestSchema,
  type InspectionChoices,
  type InspectionMaterial,
  type MaterialRequest,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';

/** The delivery as it is typed: every field as text, until it is sent. */
export interface MaterialValues {
  readonly materialSubmittalId: string;
  readonly noMasReason: string;
  readonly brand: string;
  readonly model: string;
  readonly batchOrHeatNo: string;
  readonly quantity: string;
  readonly uom: string;
  readonly poRef: string;
  readonly deliveryRef: string;
  readonly damageFound: '' | 'yes' | 'no';
  readonly damageNotes: string;
}

export function materialValues(of: InspectionMaterial | undefined): MaterialValues {
  return {
    materialSubmittalId: of?.materialSubmittalId ?? '',
    noMasReason: of?.noMasReason ?? '',
    brand: of?.brand ?? '',
    model: of?.model ?? '',
    batchOrHeatNo: of?.batchOrHeatNo ?? '',
    quantity: of ? String(of.quantity) : '',
    uom: of?.uom ?? '',
    poRef: of?.poRef ?? '',
    deliveryRef: of?.deliveryRef ?? '',
    damageFound: of ? (of.damageFound ? 'yes' : 'no') : '',
    damageNotes: of?.damageNotes ?? '',
  };
}

/**
 * What the server is sent, or `null` while the contract would refuse it. A submittal and a reason
 * exclude each other, and damage notes go exactly with damage.
 */
export function materialBody(values: MaterialValues): MaterialRequest | null {
  const filled = Object.fromEntries(
    Object.entries<string>({ ...values }).flatMap(([key, value]) =>
      value.trim() === '' ? [] : [[key, value.trim()]],
    ),
  );
  if (values.materialSubmittalId !== '') delete filled['noMasReason'];
  if (values.damageFound !== 'yes') delete filled['damageNotes'];
  const parsed = materialRequestSchema.safeParse({
    ...filled,
    quantity: Number(values.quantity),
    damageFound: values.damageFound === '' ? undefined : values.damageFound === 'yes',
  });
  return parsed.success ? parsed.data : null;
}

export function MaterialFields({
  values,
  submittals,
  isTried,
  onChange,
}: {
  readonly values: MaterialValues;
  /** Absent for a person whose role may pick none. */
  readonly submittals: InspectionChoices['materialSubmittals'];
  readonly isTried: boolean;
  readonly onChange: (values: MaterialValues) => void;
}) {
  const { t, i18n } = useTranslation('quality');
  const set = (field: keyof MaterialValues) => (event: { target: { value: string } }) => {
    onChange({ ...values, [field]: event.target.value });
  };
  const missing = (field: keyof MaterialValues) =>
    isTried && values[field].trim() === '' ? t('inspection.required') : undefined;
  const quantity = Number(values.quantity);
  const wrongQuantity =
    isTried && !materialRequestSchema.shape.quantity.safeParse(quantity).success
      ? t('material.quantityWrong')
      : undefined;
  const text = (
    field: 'brand' | 'model' | 'batchOrHeatNo' | 'uom' | 'poRef' | 'deliveryRef',
    required = false,
  ) => (
    <TextField
      label={t(`material.${field}`)}
      value={values[field]}
      maxLength={field === 'uom' ? MATERIAL_LIMITS.unit : MATERIAL_LIMITS.name}
      error={required ? missing(field) : undefined}
      onChange={set(field)}
    />
  );
  const title = (one: NonNullable<typeof submittals>[number]) =>
    (i18n.resolvedLanguage === 'ar' ? one.titleAr : one.titleEn) ?? one.titleEn ?? one.titleAr;

  return (
    <>
      {submittals && (
        <Select
          label={t('material.submittal')}
          value={values.materialSubmittalId}
          placeholder={t('material.noSubmittal')}
          options={submittals.map((one) => ({
            value: one.id,
            label: [one.ref, t('material.revision', { number: one.revisionNo }), title(one)]
              .filter(Boolean)
              .join(' · '),
          }))}
          onChange={set('materialSubmittalId')}
        />
      )}
      {values.materialSubmittalId === '' && (
        <TextArea
          label={t('material.noMasReason')}
          hint={submittals ? undefined : t('material.submittalHidden')}
          value={values.noMasReason}
          error={missing('noMasReason')}
          onChange={set('noMasReason')}
        />
      )}
      {text('brand', true)}
      <div className="grid gap-3 sm:grid-cols-2">
        {text('model')}
        {text('batchOrHeatNo')}
        <TextField
          label={t('material.quantity')}
          inputMode="decimal"
          value={values.quantity}
          error={wrongQuantity}
          onChange={set('quantity')}
        />
        {text('uom', true)}
        {text('poRef')}
        {text('deliveryRef')}
      </div>
      <Select
        label={t('material.damageFound')}
        value={values.damageFound}
        error={missing('damageFound')}
        placeholder={t('inspection.choose')}
        options={[
          { value: 'no', label: t('material.damage.no') },
          { value: 'yes', label: t('material.damage.yes') },
        ]}
        onChange={set('damageFound')}
      />
      {values.damageFound === 'yes' && (
        <TextArea
          label={t('material.damageNotes')}
          value={values.damageNotes}
          error={missing('damageNotes')}
          onChange={set('damageNotes')}
        />
      )}
    </>
  );
}
