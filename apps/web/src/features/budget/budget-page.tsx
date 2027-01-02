import type { Budget, CostCode } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { CodeDialog } from './code-dialog';
import { CommitmentsDialog } from './commitments-dialog';
import { formatSigned } from './money';
import { useBudget } from './queries';

/** A company with no budget yet records it in dirhams. */
const DEFAULT_CURRENCY = 'AED';

type Open =
  | { readonly kind: 'new' }
  | { readonly kind: 'edit' | 'commitments'; readonly code: CostCode }
  | null;

/** The cost codes, budget and committed cost of the reader's own company, and nobody else's. */
export function BudgetPage() {
  const { t } = useTranslation('budget');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const budget = useBudget(useSignedInUser(), projectId);
  const [open, setOpen] = useState<Open>(null);
  const data = budget.data;
  const currency = data?.currency ?? DEFAULT_CURRENCY;
  const close = () => {
    setOpen(null);
  };

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          data?.canEdit && (
            <Button
              onClick={() => {
                setOpen({ kind: 'new' });
              }}
            >
              {t('new')}
            </Button>
          )
        }
      />
      {budget.error ? (
        <ErrorState
          title={t('errorTitle')}
          error={budget.error}
          onRetry={() => void budget.refetch()}
          className="mb-4"
        />
      ) : null}
      {data && data.items.length > 0 && <Totals totals={data.totals} currency={currency} />}
      {(!budget.error || data) && (
        <Codes data={data} currency={currency} isLoading={budget.isPending} onOpen={setOpen} />
      )}
      {(open?.kind === 'new' || open?.kind === 'edit') && (
        <CodeDialog
          projectId={projectId}
          currency={currency}
          code={open.kind === 'edit' ? open.code : undefined}
          onClose={close}
        />
      )}
      {open?.kind === 'commitments' && data && (
        <CommitmentsDialog
          projectId={projectId}
          currency={currency}
          code={open.code}
          contracts={data.contractChoices}
          onClose={close}
        />
      )}
    </>
  );
}

function Totals({
  totals,
  currency,
}: {
  readonly totals: Budget['totals'];
  readonly currency: string;
}) {
  const { t } = useTranslation('budget');
  const { locale } = useFormatters();
  const rows = [
    { label: t('field.budget'), amount: totals.budgetMinor },
    { label: t('field.committed'), amount: totals.committedMinor },
    { label: t('field.forecast'), amount: totals.forecastMinor },
  ];
  return (
    <>
      <dl className="mb-4 flex flex-wrap gap-x-10 gap-y-3">
        {rows.map(({ label, amount }) => (
          <div key={label}>
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="text-xl font-medium">
              <bdi>{formatAmount(amount, currency, locale)}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {totals.codesWithoutForecast > 0 && (
        <p className="mb-4 text-sm text-text-muted">
          {t('withoutForecast', { count: totals.codesWithoutForecast })}
        </p>
      )}
    </>
  );
}

/** A table from tablet width up; on a phone a list with the same facts. */
function Codes({
  data,
  currency,
  isLoading,
  onOpen,
}: {
  readonly data: Budget | undefined;
  readonly currency: string;
  readonly isLoading: boolean;
  readonly onOpen: (open: Open) => void;
}) {
  const { t } = useTranslation('budget');
  const { locale } = useFormatters();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const codes = data?.items ?? [];
  const money = (minor: number | null) =>
    minor === null ? (
      <span className="text-text-muted">{t('notSet')}</span>
    ) : (
      <bdi>{formatSigned(minor, currency, locale)}</bdi>
    );
  const name = (code: CostCode) => (
    <>
      <span className="font-medium">
        <bdi dir="ltr">{code.code}</bdi> · <bdi>{code.name}</bdi>
      </span>
      {code.allocations.length > 0 && (
        <ul aria-label={t('commitments.of', { code: code.code })} className="text-sm">
          {code.allocations.map((row) => (
            <li key={row.contractId} className="text-text-muted">
              <bdi>{row.reference}</bdi>: {money(row.amountMinor)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
  const actions = (code: CostCode) =>
    data?.canEdit && (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          aria-label={t('editOf', { code: code.code })}
          onClick={() => {
            onOpen({ kind: 'edit', code });
          }}
        >
          {t('editShort')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          aria-label={t('commitments.title', { code: code.code })}
          onClick={() => {
            onOpen({ kind: 'commitments', code });
          }}
        >
          {t('commitments.short')}
        </Button>
      </div>
    );
  const empty = (
    <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
  );
  const figures = [
    { key: 'budget', pick: (c: CostCode) => c.budgetMinor },
    { key: 'committed', pick: (c: CostCode) => c.committedMinor },
    { key: 'forecast', pick: (c: CostCode) => c.forecastMinor },
    { key: 'toComplete', pick: (c: CostCode) => c.toCompleteMinor },
  ] as const;

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (codes.length === 0) return empty;
    return (
      <ul
        aria-label={t('caption')}
        className="overflow-hidden rounded-card border border-card-line bg-surface"
      >
        {codes.map((code) => (
          <li
            key={code.id}
            className="flex flex-col gap-2 border-b border-divider p-3 last:border-b-0"
          >
            <div>{name(code)}</div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
              {figures.map(({ key, pick }) => (
                <div key={key}>
                  <dt className="text-sm text-text-muted">{t(`field.${key}`)}</dt>
                  <dd>{money(pick(code))}</dd>
                </div>
              ))}
            </dl>
            {actions(code)}
          </li>
        ))}
      </ul>
    );
  }

  const columns: readonly DataTableColumn<CostCode>[] = [
    { key: 'code', header: t('field.name'), cell: name },
    ...figures.map(({ key, pick }) => ({
      key,
      header: t(`field.${key}`),
      align: 'end' as const,
      cell: (code: CostCode) => money(pick(code)),
    })),
    ...(data?.canEdit ? [{ key: 'actions', header: t('field.actions'), cell: actions }] : []),
  ];
  return (
    <DataTable
      caption={t('caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={codes}
      getRowId={(code) => code.id}
      isLoading={isLoading}
      emptyState={empty}
    />
  );
}
