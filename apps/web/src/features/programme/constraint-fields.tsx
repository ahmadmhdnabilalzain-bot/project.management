/** The primary and secondary date limit of an activity (design programme.md §3.6). */
import { CONSTRAINT_TYPES, type ConstraintType } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { secondaryTypesOf, type Values } from './activity-form';

type FieldProps = (key: keyof Values) => {
  readonly value: string;
  readonly onChange: (event: { target: { value: string } }) => void;
  readonly error: string | undefined;
};

export function ConstraintFields({
  values,
  field,
}: {
  readonly values: Values;
  readonly field: FieldProps;
}) {
  const { t } = useTranslation('programme');
  const optionsOf = (types: readonly ConstraintType[]) => [
    { value: '', label: t('constraint.none') },
    ...types.map((type) => ({ value: type, label: t(`constraint.${type}`) })),
  ];
  const seconds = secondaryTypesOf(values.constraintType);
  return (
    <details className="sm:col-span-2" open={values.constraintType !== '' || undefined}>
      <summary className="min-h-11 cursor-pointer py-2 font-medium">
        {t('activity.constraints')}
      </summary>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label={t('field.constraintType')}
          options={optionsOf(CONSTRAINT_TYPES)}
          {...field('constraintType')}
        />
        {values.constraintType !== '' && (
          <TextField type="date" label={t('field.constraintDate')} {...field('constraintDate')} />
        )}
        {seconds.length > 0 && (
          <Select
            label={t('field.constraint2Type')}
            options={optionsOf(seconds)}
            {...field('constraint2Type')}
          />
        )}
        {seconds.some((type) => type === values.constraint2Type) && (
          <TextField type="date" label={t('field.constraint2Date')} {...field('constraint2Date')} />
        )}
      </div>
    </details>
  );
}
