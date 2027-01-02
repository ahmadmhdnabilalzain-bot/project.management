import { useTranslation } from 'react-i18next';
import { Button, Card, Select, TextArea, TextField } from '../../components/ui';
import { CLAUSE_KINDS, type ClauseForm, type ClauseKind, type FieldErrors } from './model';

/** One clause of the draft: what it says, and what an offer is measured against. */
export function ClauseFields({
  index,
  clause,
  errors,
  onChange,
  onRemove,
}: {
  readonly index: number;
  readonly clause: ClauseForm;
  readonly errors: FieldErrors;
  readonly onChange: (changes: Partial<ClauseForm>) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation('document-control');
  const heading = t('requirements.clause.number', { number: String(index + 1) });
  const error = (field: string) => {
    const found = errors.get(`body.clauses.${String(index)}.${field}`);
    return found === undefined ? undefined : t(`requirements.error.${found}`);
  };
  const text = (
    field: 'clause' | 'value' | 'min' | 'max' | 'unit',
    at: string = field,
    maxLength = 24,
  ) => (
    <TextField
      label={t(`requirements.clause.${field}`)}
      required
      dir="ltr"
      inputMode={field === 'clause' || field === 'unit' ? undefined : 'decimal'}
      maxLength={maxLength}
      value={clause[field]}
      error={error(at)}
      onChange={(event) => {
        onChange({ [field]: event.target.value });
      }}
    />
  );
  const list = (field: 'options' | 'standards') => (
    <TextArea
      label={t(`requirements.clause.${field}`)}
      hint={t('requirements.clause.onePerLine')}
      required
      rows={3}
      value={clause[field]}
      error={error(field)}
      onChange={(event) => {
        onChange({ [field]: event.target.value });
      }}
    />
  );
  const { kind } = clause;

  return (
    <Card>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{heading}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {text('clause', 'clause', 32)}
          <Select
            label={t('requirements.clause.kind')}
            options={CLAUSE_KINDS.map((value) => ({
              value,
              label: t(`requirements.kind.${value}`),
            }))}
            value={kind}
            onChange={(event) => {
              onChange({ kind: event.target.value as ClauseKind });
            }}
          />
        </div>
        <TextArea
          label={t('requirements.clause.textEn')}
          required
          dir="ltr"
          rows={2}
          maxLength={1000}
          value={clause.textEn}
          error={error('text.en')}
          onChange={(event) => {
            onChange({ textEn: event.target.value });
          }}
        />
        <TextArea
          label={t('requirements.clause.textAr')}
          required
          dir="rtl"
          lang="ar"
          rows={2}
          maxLength={1000}
          value={clause.textAr}
          error={error('text.ar')}
          onChange={(event) => {
            onChange({ textAr: event.target.value });
          }}
        />
        {(kind === 'at_least' || kind === 'at_most' || kind === 'equal') && (
          <div className="grid gap-3 sm:grid-cols-2">
            {text('value')}
            {text('unit')}
          </div>
        )}
        {kind === 'between' && (
          <div className="grid gap-3 sm:grid-cols-3">
            {text('min')}
            {text('max')}
            {text('unit')}
          </div>
        )}
        {kind === 'one_of' && list('options')}
        {kind === 'yes_no' && (
          <Select
            label={t('requirements.clause.expected')}
            options={(['yes', 'no'] as const).map((value) => ({
              value,
              label: t(`requirements.criterion.${value}`),
            }))}
            value={clause.expected}
            onChange={(event) => {
              onChange({ expected: event.target.value as ClauseForm['expected'] });
            }}
          />
        )}
        {kind === 'standard' && (
          <>
            {list('standards')}
            <Select
              label={t('requirements.clause.match')}
              options={(['all', 'any'] as const).map((value) => ({
                value,
                label: t(`requirements.match.${value}`),
              }))}
              value={clause.match}
              onChange={(event) => {
                onChange({ match: event.target.value as ClauseForm['match'] });
              }}
            />
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={clause.mandatory}
              onChange={(event) => {
                onChange({ mandatory: event.target.checked });
              }}
            />
            {t('requirements.clause.mandatory')}
          </label>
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
