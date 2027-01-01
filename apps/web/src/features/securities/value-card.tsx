import { SECURITY_NUMBER_MAX } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { amountText, formatAmount, parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { useSecurityValue, useSetSecurityValue } from './queries';
import { VALUE_FIELDS, type AnyValue, type Family } from './securities';

/** The currency a first entry is made in; a stored one keeps its own. */
const CURRENCY = 'AED';

interface CardProps {
  readonly family: Family;
  readonly projectId: string;
  readonly id: string;
}

/** Drawn for the money side only; the server answers nobody else. */
export function ValueCard({ family, projectId, id, canWrite }: CardProps & { canWrite: boolean }) {
  const { t } = useTranslation('securities');
  const { locale } = useFormatters();
  const value = useSecurityValue(useSignedInUser(), projectId, family, id);
  const [isEditing, setEditing] = useState(false);
  const status = value.error instanceof ApiError ? value.error.status : undefined;
  if (status === 403 || value.isPending) return null;
  const isNotEntered = status === 404;
  const { data } = value;
  const fields = VALUE_FIELDS[family];

  return (
    <Card title={t(`value.${family}Title`)}>
      {value.error && !isNotEntered ? (
        <ErrorState
          title={t('value.errorTitle')}
          error={value.error}
          onRetry={() => void value.refetch()}
          headingLevel={3}
        />
      ) : null}
      {isNotEntered && <p className="text-text-muted">{t('value.none')}</p>}
      {data && (
        <dl className="flex flex-col gap-2">
          <div>
            <dt className="text-sm text-text-muted">{t(`value.${fields.number}`)}</dt>
            <dd className="break-words">
              <bdi>{data[fields.number]}</bdi>
            </dd>
          </div>
          {fields.amounts.map((field) => (
            <div key={field}>
              <dt className="text-sm text-text-muted">{t(`value.${field}`)}</dt>
              <dd className="text-xl font-medium">
                <bdi>{formatAmount(data[field] ?? 0, data.currency, locale)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-2 text-sm text-text-muted">{t('value.onlyParties')}</p>
      {canWrite && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'value.change' : 'value.record')}
        </Button>
      )}
      {isEditing && (
        <ValueDialog
          family={family}
          projectId={projectId}
          id={id}
          stored={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}

function ValueDialog({
  family,
  projectId,
  id,
  stored,
  onClose,
}: CardProps & { readonly stored: AnyValue | undefined; readonly onClose: () => void }) {
  const { t } = useTranslation('securities');
  const { locale } = useFormatters();
  const save = useSetSecurityValue(useSignedInUser(), projectId, family, id);
  const fields = VALUE_FIELDS[family];
  const currency = stored?.currency ?? CURRENCY;
  const [number, setNumber] = useState(stored?.[fields.number] ?? '');
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      fields.amounts.map((field) => {
        const minor = stored?.[field];
        return [field, minor === undefined ? '' : amountText(minor, currency)];
      }),
    ),
  );
  const [isChecked, setChecked] = useState(false);
  const [ifMatch] = useState(stored?.rowVersion);
  const amounts = fields.amounts.map((field) => ({
    field,
    minor: parseAmount(texts[field] ?? '', currency),
  }));

  const submit = () => {
    setChecked(true);
    if (number.trim() === '' || amounts.some(({ minor }) => minor === null)) return;
    const body = {
      currency,
      [fields.number]: number.trim(),
      ...Object.fromEntries(amounts.map(({ field, minor }) => [field, minor])),
    };
    save.mutate({ body, ...(ifMatch === undefined ? {} : { ifMatch }) }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t(stored ? 'value.change' : 'value.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={submit}
    >
      <TextField
        label={t(`value.${fields.number}`)}
        required
        dir="ltr"
        maxLength={SECURITY_NUMBER_MAX}
        value={number}
        error={isChecked && number.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setNumber(event.target.value);
        }}
      />
      {amounts.map(({ field, minor }) => (
        <TextField
          key={field}
          label={t(`value.${field}In`, { currency })}
          required
          inputMode="decimal"
          dir="ltr"
          value={texts[field] ?? ''}
          hint={
            minor === null
              ? undefined
              : t('value.preview', { amount: formatAmount(minor, currency, locale) })
          }
          error={isChecked && minor === null ? t('value.badAmount') : undefined}
          onChange={(event) => {
            setTexts({ ...texts, [field]: event.target.value });
          }}
        />
      ))}
    </FormDialog>
  );
}
