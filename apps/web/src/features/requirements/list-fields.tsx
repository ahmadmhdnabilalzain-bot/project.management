import { CERTIFICATE_KINDS, type CertificateKind } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card, Select, TextField } from '../../components/ui';
import type { CertificateForm, FieldErrors, MakerForm } from './model';

interface RowProps<Row> {
  readonly index: number;
  readonly row: Row;
  readonly errors: FieldErrors;
  readonly onChange: (changes: Partial<Row>) => void;
  readonly onRemove: () => void;
}

function useFieldError(list: 'makers' | 'certificates', index: number, errors: FieldErrors) {
  const { t } = useTranslation('document-control');
  return (field: string) => {
    const found = errors.get(`body.${list}.${String(index)}.${field}`);
    return found === undefined ? undefined : t(`requirements.error.${found}`);
  };
}

export function MakerFields({ index, row, errors, onChange, onRemove }: RowProps<MakerForm>) {
  const { t } = useTranslation('document-control');
  const error = useFieldError('makers', index, errors);
  const heading = t('requirements.maker.number', { number: String(index + 1) });
  const field = (name: 'name' | 'origin' | 'note', maxLength: number) => (
    <TextField
      label={t(`requirements.maker.${name}`)}
      required={name === 'name'}
      dir="auto"
      maxLength={maxLength}
      value={row[name]}
      error={error(name)}
      onChange={(event) => {
        onChange({ [name]: event.target.value });
      }}
    />
  );
  return (
    <Card>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{heading}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {field('name', 120)}
          {field('origin', 80)}
          {field('note', 300)}
        </div>
        <div className="flex justify-end">
          <Button
            variant="secondary"
            aria-label={`${t('requirements.remove')}: ${heading}`}
            onClick={onRemove}
          >
            {t('requirements.remove')}
          </Button>
        </div>
      </fieldset>
    </Card>
  );
}

export function CertificateFields({
  index,
  row,
  errors,
  onChange,
  onRemove,
}: RowProps<CertificateForm>) {
  const { t } = useTranslation('document-control');
  const error = useFieldError('certificates', index, errors);
  const heading = t('requirements.certificate.number', { number: String(index + 1) });
  return (
    <Card>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{heading}</legend>
        <Select
          label={t('requirements.certificate.kind')}
          options={CERTIFICATE_KINDS.map((value) => ({
            value,
            label: t(`requirements.certificate.${value}`),
          }))}
          value={row.kind}
          onChange={(event) => {
            onChange({ kind: event.target.value as CertificateKind });
          }}
        />
        <TextField
          label={t('requirements.certificate.labelEn')}
          required
          dir="ltr"
          maxLength={200}
          value={row.labelEn}
          error={error('label.en')}
          onChange={(event) => {
            onChange({ labelEn: event.target.value });
          }}
        />
        <TextField
          label={t('requirements.certificate.labelAr')}
          required
          dir="rtl"
          lang="ar"
          maxLength={200}
          value={row.labelAr}
          error={error('label.ar')}
          onChange={(event) => {
            onChange({ labelAr: event.target.value });
          }}
        />
        <div className="flex justify-end">
          <Button
            variant="secondary"
            aria-label={`${t('requirements.remove')}: ${heading}`}
            onClick={onRemove}
          >
            {t('requirements.remove')}
          </Button>
        </div>
      </fieldset>
    </Card>
  );
}
