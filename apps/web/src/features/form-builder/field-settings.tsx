import { useTranslation } from 'react-i18next';
import { Button, Select, TextField } from '../../components/ui';
import {
  addOption,
  clearSetting,
  MAX_FILES,
  MAX_PHOTOS,
  NOTE_RULES,
  updateField,
  type BuilderField,
  type EditableDocument,
} from './model';
import { WordsFields } from './words-field';

export type Change = (change: (document: EditableDocument) => EditableDocument) => void;

interface Props {
  readonly field: BuilderField;
  readonly onChange: Change;
}

const within = (text: string, least: number, most: number): number =>
  Math.min(most, Math.max(least, Math.trunc(Number(text)) || least));

function Tick({
  label,
  isOn,
  onChange,
}: {
  readonly label: string;
  readonly isOn: boolean;
  readonly onChange: (isOn: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={isOn}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      {label}
    </label>
  );
}

/** What can be set about one line, by its type. */
export function FieldSettings({ field, onChange }: Props) {
  const { t } = useTranslation('formBuilder');
  const set = (change: Partial<BuilderField>) => {
    onChange((document) => updateField(document, field.key, change));
  };
  return (
    <>
      {field.type !== 'info' && (
        <Tick
          label={t('setting.required')}
          isOn={field.required === true}
          onChange={(required) => {
            set({ required });
          }}
        />
      )}
      {field.type === 'check' && <CheckSettings field={field} onChange={onChange} />}
      {field.type === 'text' && (
        <Tick
          label={t('setting.multiline')}
          isOn={field.multiline === true}
          onChange={(multiline) => {
            set({ multiline });
          }}
        />
      )}
      {field.type === 'number' && <Bounds field={field} onChange={onChange} />}
      {(field.type === 'date' || field.type === 'datetime') && (
        <Tick
          label={t('setting.notFuture')}
          isOn={field.notFuture === true}
          onChange={(notFuture) => {
            set({ notFuture });
          }}
        />
      )}
      {field.type === 'choice' && <Options field={field} onChange={onChange} />}
      {field.type === 'attachment' && (
        <>
          <Tick
            label={t('setting.imagesOnly')}
            isOn={field.accept === 'image'}
            onChange={(isImage) => {
              set({ accept: isImage ? 'image' : 'any' });
            }}
          />
          <TextField
            label={t('setting.maxFiles')}
            type="number"
            min={1}
            max={MAX_FILES}
            value={String(field.max ?? 1)}
            onChange={(event) => {
              set({ max: within(event.target.value, 1, MAX_FILES) });
            }}
          />
        </>
      )}
    </>
  );
}

function CheckSettings({ field, onChange }: Props) {
  const { t } = useTranslation('formBuilder');
  const set = (change: Partial<BuilderField>) => {
    onChange((document) => updateField(document, field.key, change));
  };
  return (
    <>
      <Tick
        label={t('setting.allowNa')}
        isOn={field.allowNa === true}
        onChange={(allowNa) => {
          set({ allowNa });
        }}
      />
      <Select
        label={t('setting.note')}
        value={field.note ?? 'off'}
        options={NOTE_RULES.map((value) => ({ value, label: t(`note.${value}`) }))}
        onChange={(event) => {
          set({ note: event.target.value as (typeof NOTE_RULES)[number] });
        }}
      />
      <TextField
        label={t('setting.photos')}
        type="number"
        min={0}
        max={MAX_PHOTOS}
        value={String(field.photos?.max ?? 0)}
        onChange={(event) => {
          set({ photos: { max: within(event.target.value, 0, MAX_PHOTOS) } });
        }}
      />
    </>
  );
}

function Bounds({ field, onChange }: Props) {
  const { t } = useTranslation('formBuilder');
  return (
    <div className="grid grid-cols-2 gap-3">
      {(['min', 'max'] as const).map((name) => (
        <TextField
          key={name}
          label={t(`setting.${name}`)}
          inputMode="decimal"
          dir="ltr"
          value={String(field[name] ?? '')}
          onChange={(event) => {
            const typed = event.target.value.trim();
            onChange((document) =>
              typed === ''
                ? clearSetting(document, field.key, name)
                : updateField(document, field.key, { [name]: typed }),
            );
          }}
        />
      ))}
    </div>
  );
}

function Options({ field, onChange }: Props) {
  const { t } = useTranslation('formBuilder');
  const options = field.options ?? [];
  const set = (change: Partial<BuilderField>) => {
    onChange((document) => updateField(document, field.key, change));
  };
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-medium">{t('setting.options')}</legend>
      {options.map((option, index) => (
        <div key={option.key} className="flex flex-col gap-2">
          <WordsFields
            label={t('setting.option', { number: index + 1 })}
            value={option.label}
            onChange={(label) => {
              set({
                options: options.map((one) => (one.key === option.key ? { ...one, label } : one)),
              });
            }}
          />
          {options.length > 1 && (
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              aria-label={t('editor.removeNamed', {
                name: t('setting.option', { number: index + 1 }),
              })}
              onClick={() => {
                set({ options: options.filter((one) => one.key !== option.key) });
              }}
            >
              {t('editor.remove')}
            </Button>
          )}
        </div>
      ))}
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => {
          onChange((document) => addOption(document, field.key));
        }}
      >
        {t('setting.addOption')}
      </Button>
      <Tick
        label={t('setting.multiple')}
        isOn={field.multiple === true}
        onChange={(multiple) => {
          set({ multiple });
        }}
      />
    </fieldset>
  );
}
