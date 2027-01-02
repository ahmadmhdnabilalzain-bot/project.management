import { VALUATION_BASES, type VariationDetail, type VariationPrice } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, Dialog, ErrorState, Select, TextArea, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../contracts/command-error';
import { amountText, formatAmount, parseAmount } from '../contracts/money';
import './locale-types';
import { useSavePrice, useVariationPrice } from './queries';

/**
 * Drawn only from what the price route answers. To someone outside the two contracting parties it
 * says that there is a price, and nothing else.
 */
export function PriceCard({
  projectId,
  variation,
}: {
  readonly projectId: string;
  readonly variation: VariationDetail;
}) {
  const { t } = useTranslation('variations');
  const format = useFormatters();
  const user = useSignedInUser();
  const address = { contractId: variation.contractId, variationId: variation.id };
  const { mayReadPrice } = variation;
  const { data, error, refetch, isFetched } = useVariationPrice(user, projectId, address, {
    enabled: mayReadPrice,
  });
  const [isEditing, setEditing] = useState(false);
  const status = error instanceof ApiError ? error.status : undefined;
  const canWrite = variation.actions.includes('edit');

  // Not `isPending`: reading again after "none entered" is pending too, and would close the dialog.
  if (mayReadPrice && !isFetched) return null;
  // The server's own refusal still counts: a right can end while the page is open.
  if (!mayReadPrice || status === 403) {
    return variation.hasCost ? (
      <Card title={t('price.title')}>
        <p className="text-text-muted">{t('price.hidden')}</p>
      </Card>
    ) : null;
  }
  const isNotEntered = status === 404;
  const money = (minor: number | null, currency: string) =>
    minor === null ? '–' : <bdi>{formatAmount(minor, currency, format.locale)}</bdi>;

  return (
    <Card title={t('price.title')}>
      {error && !isNotEntered ? (
        <ErrorState
          title={t('price.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          headingLevel={3}
        />
      ) : null}
      {isNotEntered && <p className="text-text-muted">{t('price.none')}</p>}
      {data && (
        <dl className="flex flex-col gap-2">
          <div>
            <dt className="text-sm text-text-muted">{t('price.quoted')}</dt>
            <dd className="text-xl font-medium">{money(data.quotedMinor, data.currency)}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{t('price.estimated')}</dt>
            <dd>{money(data.estimatedMinor, data.currency)}</dd>
          </div>
          {data.valuationBasis !== null && (
            <div>
              <dt className="text-sm text-text-muted">{t('price.basis')}</dt>
              <dd>{t(`basis.${data.valuationBasis}`)}</dd>
            </div>
          )}
          {data.justification !== '' && (
            <div>
              <dt className="text-sm text-text-muted">{t('price.justification')}</dt>
              <dd dir="auto" className="whitespace-pre-wrap">
                {data.justification}
              </dd>
            </div>
          )}
        </dl>
      )}
      {(data !== undefined || isNotEntered) && (
        <p className="mt-3 text-sm text-text-muted">{t('price.shownToBoth')}</p>
      )}
      {canWrite && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'price.change' : 'price.record')}
        </Button>
      )}
      {isEditing && (
        <PriceDialog
          projectId={projectId}
          variation={variation}
          price={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}

function PriceDialog({
  projectId,
  variation,
  price,
  onClose,
}: {
  readonly projectId: string;
  readonly variation: VariationDetail;
  readonly price: VariationPrice | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('variations');
  const user = useSignedInUser();
  const form = useId();
  const save = useSavePrice(user, projectId, {
    contractId: variation.contractId,
    variationId: variation.id,
  });
  const [base] = useState(price);
  const written = (minor: number | null | undefined) =>
    minor === null || minor === undefined || !base ? '' : amountText(minor, base.currency);
  const [currency, setCurrency] = useState<string>(base?.currency ?? 'AED');
  const [estimated, setEstimated] = useState<string>(written(base?.estimatedMinor));
  const [quoted, setQuoted] = useState<string>(written(base?.quotedMinor));
  const [basis, setBasis] = useState<string>(base?.valuationBasis ?? '');
  const [justification, setJustification] = useState(base?.justification ?? '');
  const [isTried, setTried] = useState(false);

  const isCurrency = /^[A-Z]{3}$/.test(currency);
  /** `null` for an empty field, `undefined` for one that is not an amount. */
  const amount = (text: string): number | null | undefined => {
    if (text.trim() === '') return null;
    if (!isCurrency) return undefined;
    const sign = text.trim().startsWith('-') ? -1 : 1;
    const minor = parseAmount(text.trim().replace(/^-/, ''), currency);
    return minor === null ? undefined : sign * minor;
  };
  const amountError = (text: string) =>
    isTried && amount(text) === undefined ? t('formError.amount') : undefined;
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const estimatedMinor = amount(estimated);
    const quotedMinor = amount(quoted);
    if (!isCurrency || estimatedMinor === undefined || quotedMinor === undefined) return;
    save.mutate(
      {
        price: base,
        body: {
          currency,
          estimatedMinor,
          quotedMinor,
          valuationBasis: VALUATION_BASES.find((known) => known === basis) ?? null,
          justification: justification.trim(),
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(price ? 'price.change' : 'price.record')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        <TextField
          label={t('price.currency')}
          required
          dir="ltr"
          maxLength={3}
          value={currency}
          error={isTried && !isCurrency ? t('formError.currency') : undefined}
          onChange={(event) => {
            setCurrency(event.target.value.toUpperCase());
          }}
        />
        <TextField
          label={t('price.estimated')}
          dir="ltr"
          inputMode="decimal"
          value={estimated}
          error={amountError(estimated)}
          onChange={(event) => {
            setEstimated(event.target.value);
          }}
        />
        <TextField
          label={t('price.quoted')}
          dir="ltr"
          inputMode="decimal"
          value={quoted}
          error={amountError(quoted)}
          onChange={(event) => {
            setQuoted(event.target.value);
          }}
        />
        <Select
          label={t('price.basis')}
          placeholder={t('field.choose')}
          options={VALUATION_BASES.map((known) => ({ value: known, label: t(`basis.${known}`) }))}
          value={basis}
          onChange={(event) => {
            setBasis(event.target.value);
          }}
        />
        <TextArea
          label={t('price.justification')}
          rows={4}
          maxLength={4000}
          value={justification}
          onChange={(event) => {
            setJustification(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
