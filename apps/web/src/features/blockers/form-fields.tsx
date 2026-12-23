import { BLOCKER_IMPACT_LEVELS, type BlockerDirectory } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Heading, Select, TextArea, TextField } from '../../components/ui';
import type { Errors, Field, Values } from './form-model';
import { useNames } from './names';
import type { ReactNode } from 'react';

export interface FieldsProps {
  readonly values: Values;
  readonly errors: Errors;
  readonly directory: BlockerDirectory;
  readonly onChange: (change: Partial<Values>) => void;
}

/** A titled part of a form. */
export function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-3 border-t border-card-line pt-4">
      <legend className="sr-only">{title}</legend>
      <Heading level={2} className="text-lg">
        {title}
      </Heading>
      <div className="grid gap-3 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function useFieldProps({ values, errors, onChange }: FieldsProps) {
  const { t } = useTranslation('blockers');
  return (field: Exclude<Field, 'hasCost'>) => {
    const error = errors[field];
    return {
      value: values[field],
      error: error && t(`form.${error}`),
      onChange: (event: { readonly target: { readonly value: string } }) => {
        onChange({ [field]: event.target.value });
      },
    };
  };
}

export function TitleFields(props: FieldsProps) {
  const { t } = useTranslation('blockers');
  const bind = useFieldProps(props);
  return (
    <>
      <TextField
        label={t('form.titleEn')}
        hint={t('form.titleHint')}
        maxLength={200}
        dir="auto"
        {...bind('titleEn')}
      />
      <TextField
        label={t('form.titleAr')}
        maxLength={200}
        lang="ar"
        dir="auto"
        {...bind('titleAr')}
      />
      <TextArea
        label={t('form.description')}
        hint={t('dialog.noPrices')}
        maxLength={4000}
        className="md:col-span-2"
        {...bind('description')}
      />
    </>
  );
}

/** The place, with what stands above it in its name, so that "Level 3" is never ambiguous. */
export function PlaceField({
  keep,
  ...props
}: FieldsProps & {
  /** A place already on the record stays choosable even if the person may not raise there. */
  readonly keep?: string | null;
}) {
  const { t } = useTranslation('blockers');
  const names = useNames(props.directory);
  const bind = useFieldProps(props);
  return (
    <Select
      label={t('form.place')}
      hint={t('form.placeHint')}
      options={[
        { value: '', label: t('form.none') },
        ...props.directory.locations
          .filter((place) => place.canRaise || place.id === keep)
          .map((place) => ({ value: place.id, label: names.place(place.id) })),
      ]}
      {...bind('locationId')}
    />
  );
}

export function ImpactFields(props: FieldsProps) {
  const { t } = useTranslation('blockers');
  const bind = useFieldProps(props);
  return (
    <>
      <Select
        label={t('form.impact')}
        options={BLOCKER_IMPACT_LEVELS.map((value) => ({ value, label: t(`impact.${value}`) }))}
        {...bind('impactLevel')}
      />
      <TextField
        type="number"
        min={0}
        inputMode="numeric"
        label={t('form.crew')}
        {...bind('crewIdleCount')}
      />
      <TextField
        type="number"
        min={0}
        step="0.1"
        inputMode="decimal"
        label={t('form.delay')}
        {...bind('estimatedDelayDays')}
      />
    </>
  );
}
