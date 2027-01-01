import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  Select,
  TextArea,
  TextField,
  type SelectOption,
} from '../../components/ui';
import { CommandError } from './command-error';

export type Field = {
  readonly name: string;
  readonly label: string;
  readonly isOptional?: boolean;
  readonly hint?: string;
  readonly initial?: string;
  /** Left out, and not asked for, while this answers `false`. */
  readonly isShown?: (values: Values) => boolean;
} & (
  | { readonly type: 'text' | 'area' | 'date' | 'time' | 'file' }
  | { readonly type: 'select'; readonly options: readonly SelectOption[] }
);

export type Values = Readonly<Record<string, string>>;
export type Files = Readonly<Record<string, File>>;

/** The forms of this area: labelled fields, each required unless said, and one submit. */
export function FormDialog({
  title,
  submitLabel,
  fields,
  isBusy,
  error,
  note,
  check,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly submitLabel?: string;
  readonly fields: readonly Field[];
  readonly isBusy: boolean;
  readonly error: unknown;
  /** Progress or a refusal that is not the server's. */
  readonly note?: ReactNode;
  /** A problem with what was typed, shown on the field it names. */
  readonly check?: (values: Values) => Readonly<Record<string, string>> | undefined;
  readonly onClose: () => void;
  readonly onSave: (values: Values, files: Files) => void;
}) {
  const { t } = useTranslation('authority');
  const form = useId();
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(fields.map((field) => [field.name, field.initial ?? ''])),
  );
  const [files, setFiles] = useState<Files>({});
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const shown = fields.filter((field) => field.isShown?.(values) ?? true);

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    const missing = shown.filter(
      (field) =>
        !field.isOptional &&
        (field.type === 'file'
          ? files[field.name] === undefined
          : (values[field.name] ?? '').trim() === ''),
    );
    const found = {
      ...check?.(values),
      ...Object.fromEntries(missing.map((field) => [field.name, t('required')])),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    // A hidden field is not part of what is sent.
    onSave(
      Object.fromEntries(shown.map((field) => [field.name, (values[field.name] ?? '').trim()])),
      files,
    );
  };

  const control = (field: Field) => {
    const common = {
      label: field.label,
      error: problems[field.name],
      ...(field.hint === undefined ? {} : { hint: field.hint }),
    };
    const set = (event: { target: { value: string } }) => {
      const { value } = event.target;
      setValues((now) => ({ ...now, [field.name]: value }));
    };
    const value = values[field.name] ?? '';
    if (field.type === 'select') {
      return (
        <Select
          {...common}
          value={value}
          placeholder={t('choose')}
          options={field.options}
          onChange={set}
        />
      );
    }
    if (field.type === 'area') return <TextArea {...common} value={value} onChange={set} />;
    if (field.type === 'file') {
      return (
        <TextField
          {...common}
          type="file"
          accept="application/pdf,image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            setFiles((now) => {
              const { [field.name]: _gone, ...rest } = now;
              return file === undefined ? rest : { ...rest, [field.name]: file };
            });
          }}
        />
      );
    }
    return <TextField {...common} type={field.type} value={value} onChange={set} />;
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      hasEntries={Object.keys(files).length > 0}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {submitLabel ?? t('save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        {shown.map((field) => (
          <div key={field.name}>{control(field)}</div>
        ))}
      </form>
      {note}
      <CommandError error={error} />
    </Dialog>
  );
}
