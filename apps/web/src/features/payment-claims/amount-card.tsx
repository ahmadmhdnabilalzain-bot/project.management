import type { PaymentClaimAmount } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { amountText, formatAmount, parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { CLAIM_PERMISSIONS } from './permissions';
import { useClaimAmount, useSetAmount } from './queries';

/**
 * The contractor's own amount (L-062). It is asked only by a person who may open amounts, and drawn
 * only from what the route answers: a refusal leaves no trace on the page.
 */
export function AmountCard({
  projectId,
  claimId,
}: {
  readonly projectId: string;
  readonly claimId: string;
}) {
  const { t } = useTranslation('payment-claims');
  const format = useFormatters();
  const user = useSignedInUser();
  const can = useCan();
  const isAsked = can(CLAIM_PERMISSIONS.viewAmount);
  const { data, error, refetch, isPending } = useClaimAmount(user, projectId, claimId, isAsked);
  const [isEditing, setEditing] = useState(false);
  const status = error instanceof ApiError ? error.status : undefined;
  // Until the server has answered, nothing says that there is anything to show.
  // An open dialog holds the card: asking again after a save makes the query pending, and hiding
  // the card then would unmount the dialog before it hears that it may close.
  if (!isAsked || status === 403 || (isPending && !isEditing)) return null;
  const isNotEntered = status === 404;

  return (
    <Card title={t('amount.title')}>
      {error && !isNotEntered && (
        <ErrorState
          title={t('amount.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          headingLevel={3}
        />
      )}
      {isNotEntered && <p className="text-text-muted">{t('amount.none')}</p>}
      {data && (
        <p className="text-xl font-medium">
          <bdi>{formatAmount(data.amountMinor, data.currency, format.locale)}</bdi>
        </p>
      )}
      <p className="text-sm text-text-muted">{t('amount.private')}</p>
      {can(CLAIM_PERMISSIONS.edit) && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'amount.change' : 'amount.record')}
        </Button>
      )}
      {isEditing && (
        <AmountDialog
          projectId={projectId}
          claimId={claimId}
          stored={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}

function AmountDialog({
  projectId,
  claimId,
  stored,
  onClose,
}: {
  readonly projectId: string;
  readonly claimId: string;
  readonly stored: PaymentClaimAmount | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('payment-claims');
  const format = useFormatters();
  const user = useSignedInUser();
  const save = useSetAmount(user, projectId, claimId);
  // A claim is in the currency it was first entered in; a new one starts in dirhams.
  const currency = stored?.currency ?? 'AED';
  const [text, setText] = useState(() =>
    stored ? amountText(stored.amountMinor, stored.currency) : '',
  );
  const [isBad, setBad] = useState(false);
  const [ifMatch] = useState(stored?.rowVersion);
  const minor = parseAmount(text, currency);

  return (
    <FormDialog
      title={t(stored ? 'amount.change' : 'amount.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => {
        setBad(minor === null);
        if (minor === null) return;
        save.mutate(
          {
            body: { currency, amountMinor: minor },
            ...(ifMatch === undefined ? {} : { ifMatch }),
          },
          { onSuccess: onClose },
        );
      }}
    >
      <TextField
        label={t('amount.field', { currency })}
        inputMode="decimal"
        dir="ltr"
        value={text}
        hint={
          minor === null
            ? undefined
            : t('amount.preview', { amount: formatAmount(minor, currency, format.locale) })
        }
        error={isBad ? t('amount.bad') : undefined}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </FormDialog>
  );
}
