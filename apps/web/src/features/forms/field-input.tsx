import type { FormField, FormFieldOf } from '@pm/forms';
import type { FormPlace } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';
import { FilesField, type FileContext } from './files-field';
import { showsNote, takesNote } from './model';
import { plain, useWords } from './words';

export interface FieldInputProps {
  readonly field: FormField;
  readonly answer: unknown;
  readonly isRequired: boolean;
  readonly error: string | undefined;
  readonly places: readonly FormPlace[];
  readonly files: FileContext;
  readonly onChange: (answer: unknown) => void;
}

const DEFAULT_PHOTOS = 10;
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
    onChange(event.target.value);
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
            onChange(picked === '' ? '' : new Date(picked).toISOString());
          }}
        />
      );
    case 'choice':
      return <ChoiceInput {...props} field={field} />;
    case 'check':
      return <CheckInput {...props} field={field} />;
    case 'attachment':
      return (
        <FieldSet legend={label} error={error}>
          <FilesField
            label={t('files.add')}
            ids={Array.isArray(answer) ? (answer as string[]) : []}
            max={field.max ?? DEFAULT_ATTACHMENTS}
            imagesOnly={field.accept === 'image'}
            context={props.files}
            onChange={onChange}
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
            onChange(event.target.value === '' ? '' : { lbsNodeId: event.target.value });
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

function FieldSet({
  legend,
  error,
  children,
}: {
  readonly legend: string;
  readonly error: string | undefined;
  readonly children: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {children}
      <p aria-live="polite" className={error ? 'text-sm text-critical' : 'sr-only'}>
        {error}
      </p>
    </fieldset>
  );
}

/** A radio or tick box with its words, tall enough for a thumb. */
function Option({
  type,
  name,
  checked,
  label,
  onChange,
}: {
  readonly type: 'radio' | 'checkbox';
  readonly name: string;
  readonly checked: boolean;
  readonly label: string;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2">
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-5 accent-accent"
      />
      {label}
    </label>
  );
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
          onChange(event.target.value);
        }}
      />
    );
  }
  const held = Array.isArray(answer) ? (answer as string[]) : [];
  return (
    <FieldSet legend={words(field.label)} error={error}>
      {options.map(({ value, label }) => (
        <Option
          key={value}
          type="checkbox"
          name={name}
          label={label}
          checked={held.includes(value)}
          onChange={(checked) => {
            onChange(checked ? [...held, value] : held.filter((key) => key !== value));
          }}
        />
      ))}
    </FieldSet>
  );
}

interface CheckValue {
  readonly value?: 'yes' | 'no' | 'na';
  readonly note?: string;
  readonly photos?: readonly string[];
}

/** One item of a checklist: yes, no or not applicable, with its note and photos. */
function CheckInput({
  field,
  answer,
  error,
  files,
  onChange,
}: FieldInputProps & { readonly field: FormFieldOf<'check'> }) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const name = useId();
  const held = (answer ?? {}) as CheckValue;
  const set = (change: Partial<CheckValue>) => {
    const { value, note, photos } = { ...held, ...change };
    // Without yes, no or not applicable there is no answer for a note to belong to.
    if (value === undefined) return;
    onChange({
      value,
      ...(note && takesNote(field, value) ? { note } : {}),
      ...(photos?.length ? { photos } : {}),
    });
  };
  const choices = ['yes', 'no', ...(field.allowNa ? (['na'] as const) : [])] as const;
  const noteWanted = held.value !== undefined && showsNote(field, held.value, held.note);
  const maxPhotos = field.photos?.max ?? DEFAULT_PHOTOS;
  return (
    <FieldSet legend={words(field.label)} error={error}>
      <div className="flex flex-wrap gap-x-6">
        {choices.map((choice) => (
          <Option
            key={choice}
            type="radio"
            name={name}
            label={t(`check.${choice}`)}
            checked={held.value === choice}
            onChange={() => {
              set({ value: choice });
            }}
          />
        ))}
      </div>
      {noteWanted && (
        <TextArea
          label={t('check.note')}
          dir="auto"
          value={held.note ?? ''}
          onChange={(event) => {
            set({ note: event.target.value });
          }}
        />
      )}
      {held.value !== undefined && field.photos !== undefined && maxPhotos > 0 && (
        <FilesField
          label={t('check.photos')}
          ids={held.photos ?? []}
          max={maxPhotos}
          imagesOnly
          context={files}
          onChange={(photos) => {
            set({ photos });
          }}
        />
      )}
    </FieldSet>
  );
}
