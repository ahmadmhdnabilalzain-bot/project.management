import type { FormFieldOf } from '@pm/forms';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { TextArea } from '../../components/ui';
import type { FieldInputProps } from './field-input';
import { FieldSet, Option } from './field-set';
import { FilesField } from './files-field';
import { showsNote, takesNote } from './model';
import { useWords } from './words';

const DEFAULT_PHOTOS = 10;

interface CheckValue {
  readonly value?: 'yes' | 'no' | 'na';
  readonly note?: string;
  readonly photos?: readonly string[];
}

/** One item of a checklist: yes, no or not applicable, with its note and photos. */
export function CheckInput({
  field,
  answer,
  isRequired,
  error,
  files,
  onChange,
}: FieldInputProps & { readonly field: FormFieldOf<'check'> }) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const name = useId();
  const held = (answer ?? {}) as CheckValue;
  const set = (change: (before: CheckValue) => CheckValue) => {
    onChange((previous) => {
      const before = (previous ?? {}) as CheckValue;
      const { value, note, photos } = { ...before, ...change(before) };
      // Without yes, no or not applicable there is no answer for a note to belong to.
      if (value === undefined) return previous;
      return {
        value,
        ...(note && takesNote(field, value) ? { note } : {}),
        ...(photos?.length ? { photos } : {}),
      };
    });
  };
  const choices = ['yes', 'no', ...(field.allowNa ? (['na'] as const) : [])] as const;
  const noteWanted = held.value !== undefined && showsNote(field, held.value, held.note);
  const maxPhotos = field.photos?.max ?? DEFAULT_PHOTOS;
  const errorId = `${name}-error`;
  return (
    <FieldSet legend={words(field.label)} error={error} errorId={errorId} required={isRequired}>
      <div className="flex flex-wrap gap-x-6">
        {choices.map((choice) => (
          <Option
            key={choice}
            type="radio"
            name={name}
            label={t(`check.${choice}`)}
            errorId={error ? errorId : undefined}
            checked={held.value === choice}
            onChange={() => {
              set(() => ({ value: choice }));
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
            const note = event.target.value;
            set(() => ({ note }));
          }}
        />
      )}
      {held.value !== undefined && field.photos !== undefined && maxPhotos > 0 && (
        <FilesField
          label={t('files.addPhotos')}
          ids={held.photos ?? []}
          max={maxPhotos}
          imagesOnly
          context={files}
          onChange={(update) => {
            set((before) => ({ photos: update(before.photos ?? []) }));
          }}
        />
      )}
    </FieldSet>
  );
}
