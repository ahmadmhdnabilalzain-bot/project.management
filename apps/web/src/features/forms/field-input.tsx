import type { FormField, FormFieldOf } from '@pm/forms';
import type { FormPlace } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';
import { CheckInput } from './check-input';
import { FieldSet, Option } from './field-set';
import { FilesField, type FileContext } from './files-field';
import type { Update } from './use-draft';
import { plain, useWords } from './words';

export interface FieldInputProps {
  readonly field: FormField;
  readonly answer: unknown;
  readonly isRequired: boolean;
  readonly error: string | undefined;
  readonly places: readonly FormPlace[];
  readonly files: FileContext;
  readonly onChange: (update: Update<unknown>) => void;
}

const DEFAULT_ATTACHMENTS = 20;

/** The control for one field of a form, by its type. */
export function FieldInput(props: FieldInputProps) {
  const { field, answer, isRequired, error, onChange } = props;
  const { t } = useTranslation('forms');
  const words = useWords();
  const label = words(field.label);
  const shared = {
    label,
    hint: field.type !== 'info' && field.help ? words(field.help) : undefined,
    error,
    required: isRequired,
  };
  const text = typeof answer === 'string' ? answer : '';
  const typed = (event: { readonly target: { readonly value: string } }) => {
    const { value } = event.target;
    onChange(() => value);
  };

  switch (field.type) {
    case 'text':
      return field.multiline ? (
        <TextArea {...shared} dir="auto" value={text} onChange={typed} />
      ) : (
        <TextField {...shared} dir="auto" value={text} onChange={typed} />
      );
    case 'number':
      return <TextField {...shared} inputMode="decimal" value={text} onChange={typed} />;
    case 'date':
      return <TextField {...shared} type="date" value={text} onChange={typed} />;
    case 'datetime':
      return (
        <TextField
          {...shared}
          type="datetime-local"
          value={localTime(text)}
          onChange={(event) => {
            const picked = event.target.value;
            const instant = picked === '' ? '' : new Date(picked).toISOString();
            onChange(() => instant);
          }}
        />
      );
    case 'choice':
      return <ChoiceInput {...props} field={field} />;
    case 'check':
      return <CheckInput {...props} field={field} />;
    case 'attachment':
      return (
        <FieldSet legend={label} error={error} required={isRequired}>
          <FilesField
            label={t(field.accept === 'image' ? 'files.addPhotos' : 'files.add')}
            ids={Array.isArray(answer) ? (answer as string[]) : []}
            max={field.max ?? DEFAULT_ATTACHMENTS}
            imagesOnly={field.accept === 'image'}
            context={props.files}
            error={error}
            onChange={(update) => {
              onChange((held) => update(Array.isArray(held) ? (held as string[]) : []));
            }}
          />
        </FieldSet>
      );
    case 'location':
      return (
        <Select
          {...shared}
          placeholder={t('fill.choose')}
          options={props.places.map((place) => ({ value: place.id, label: words.place(place) }))}
          value={(answer as { lbsNodeId?: string } | undefined)?.lbsNodeId ?? ''}
          onChange={(event) => {
            const { value } = event.target;
            onChange(() => (value === '' ? '' : { lbsNodeId: value }));
          }}
        />
      );
    case 'signature':
      return (
        <p className="text-sm text-text-muted">
          <span className="font-medium text-text">{label}</span> {t('fill.signedOnSubmit')}
        </p>
      );
    case 'computed':
      return (
        <p>
          <span className="text-sm font-medium">{label}</span>{' '}
          <bdi>{answer === undefined ? t('fill.calculated') : plain(answer)}</bdi>
        </p>
      );
    case 'info':
      return <p className="text-text-muted">{label}</p>;
  }
}

/** The instant in the time of the device, which is what its date and time control speaks. */
function localTime(instant: string): string {
  if (instant === '') return '';
  const at = new Date(instant);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function ChoiceInput({
  field,
  answer,
  isRequired,
  error,
  onChange,
}: FieldInputProps & { readonly field: FormFieldOf<'choice'> }) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const name = useId();
  const options = field.options
    .filter((option) => !option.retired || [answer].flat().includes(option.key))
    .map((option) => ({ value: option.key, label: words(option.label) }));
  if (!field.multiple) {
    return (
      <Select
        label={words(field.label)}
        error={error}
        required={isRequired}
        placeholder={t('fill.choose')}
        options={options}
        value={typeof answer === 'string' ? answer : ''}
        onChange={(event) => {
          const { value } = event.target;
          onChange(() => value);
        }}
      />
    );
  }
  const held = Array.isArray(answer) ? (answer as string[]) : [];
  return (
    <FieldSet
      legend={words(field.label)}
      error={error}
      errorId={`${name}-error`}
      required={isRequired}
    >
      {options.map(({ value, label }) => (
        <Option
          key={value}
          type="checkbox"
          name={name}
          label={label}
          errorId={error ? `${name}-error` : undefined}
          checked={held.includes(value)}
          onChange={(checked) => {
            onChange((now) => {
              const before = Array.isArray(now) ? (now as string[]) : [];
              return checked ? [...before, value] : before.filter((key) => key !== value);
            });
          }}
        />
      ))}
    </FieldSet>
  );
}
