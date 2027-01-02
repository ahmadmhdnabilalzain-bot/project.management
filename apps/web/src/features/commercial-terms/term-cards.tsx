import type { MoneyTerm, Term } from '@pm/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { AddMoneyTermDialog } from './add-money-term-dialog';
import { AddTermDialog } from './add-term-dialog';
import { useMoneyTerms, useTerms } from './queries';
import { rateText } from './term-input';

interface Where {
  readonly projectId: string;
  readonly contractId: string;
}

/** One statement of a term: what it is, what it says, and from when. */
function TermRow({
  name,
  value,
  effectiveFrom,
  clause,
  inForce,
}: {
  readonly name: string;
  readonly value: ReactNode;
  readonly effectiveFrom: string;
  readonly clause: string;
  readonly inForce: boolean;
}) {
  const { t } = useTranslation('commercial-terms');
  const format = useFormatters();
  return (
    <li className="py-2">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-medium">{name}</span>
        <bdi>{value}</bdi>
      </p>
      <p className="flex flex-wrap items-center gap-x-4 text-sm text-text-muted">
        <span>
          {t('field.effectiveFrom')}: {format.date(new Date(effectiveFrom))}
        </span>
        <span>
          {t('field.clause')}: <bdi>{clause}</bdi>
        </span>
        {inForce && <Badge tone="success">{t('terms.inForce')}</Badge>}
      </p>
    </li>
  );
}

export function PeriodsCard({ projectId, contractId }: Where) {
  const { t } = useTranslation('commercial-terms');
  const terms = useTerms(useSignedInUser(), projectId, contractId);
  const [isAdding, setAdding] = useState(false);
  const value = (term: Term) => {
    if (term.days !== null) return t('terms.daysValue', { days: term.days });
    if (term.key !== 'payment_due_basis') return term.text;
    return t(`basis.${term.text as 'certificate_date' | 'invoice_receipt'}`);
  };

  return (
    <Card title={t('terms.periods')}>
      {terms.error && !terms.data ? (
        <ErrorState
          title={t('terms.errorTitle')}
          error={terms.error}
          onRetry={() => void terms.refetch()}
          headingLevel={3}
        />
      ) : null}
      {terms.isPending && <Skeleton />}
      {terms.data?.items.length === 0 && (
        <p className="text-text-muted">{t('terms.periodsEmpty')}</p>
      )}
      <ul className="divide-y divide-divider">
        {terms.data?.items.map((term) => (
          <TermRow
            key={term.id}
            name={t(`term.${term.key}`)}
            value={value(term)}
            effectiveFrom={term.effectiveFrom}
            clause={term.clause}
            inForce={term.inForce}
          />
        ))}
      </ul>
      {terms.data?.canAdd && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('terms.add')}
        </Button>
      )}
      {isAdding && (
        <AddTermDialog
          projectId={projectId}
          contractId={contractId}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Card>
  );
}

/** Mounted only for the money side: asking is itself recorded. */
export function MoneyCard({ projectId, contractId, canAdd }: Where & { canAdd: boolean }) {
  const { t, i18n } = useTranslation('commercial-terms');
  const terms = useMoneyTerms(useSignedInUser(), projectId, contractId);
  const [isAdding, setAdding] = useState(false);
  const value = (term: MoneyTerm) =>
    term.basisPoints !== null
      ? `${rateText(term.basisPoints)}%`
      : formatAmount(term.amountMinor ?? 0, term.currency ?? 'AED', i18n.language);

  return (
    <Card title={t('terms.money')}>
      <p className="text-sm text-text-muted">{t('terms.moneyIntro')}</p>
      {terms.error && !terms.data ? (
        <ErrorState
          title={t('terms.errorTitle')}
          error={terms.error}
          onRetry={() => void terms.refetch()}
          headingLevel={3}
        />
      ) : null}
      {terms.isPending && <Skeleton />}
      {terms.data?.items.length === 0 && <p className="text-text-muted">{t('terms.moneyEmpty')}</p>}
      <ul className="divide-y divide-divider">
        {terms.data?.items.map((term) => (
          <TermRow
            key={term.id}
            name={t(`term.${term.key}`)}
            value={value(term)}
            effectiveFrom={term.effectiveFrom}
            clause={term.clause}
            inForce={term.inForce}
          />
        ))}
      </ul>
      {canAdd && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('terms.addMoney')}
        </Button>
      )}
      {isAdding && (
        <AddMoneyTermDialog
          projectId={projectId}
          contractId={contractId}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Card>
  );
}
