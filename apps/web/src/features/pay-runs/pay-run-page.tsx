import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  TextField,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { CalculateButton } from './calculate-button';
import { currentMonth } from './month';
import { PayLines } from './pay-lines';
import { usePayRun, usePayRunStep, type PayRunStep } from './queries';
import { ReturnDialog } from './return-dialog';

export function PayRunPage() {
  const { t } = useTranslation('pay-runs');
  useDocumentTitle(t('title'));
  const [month, setMonth] = useState(currentMonth);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader isMain title={t('title')} description={t('description')} />
      <TextField
        type="month"
        label={t('month')}
        value={month}
        onChange={(event) => {
          setMonth(event.target.value);
        }}
      />
      {/* A month of its own state: no refusal of one month stays beside another. */}
      <Month key={month} month={month} />
    </div>
  );
}

function Month({ month }: { readonly month: string }) {
  const { t } = useTranslation('pay-runs');
  const payRun = usePayRun(month);
  const step = usePayRunStep(month);
  const [isReturning, setReturning] = useState(false);

  if (!payRun.mayView) return <NotFoundPage />;
  if (month === '') return null;
  if (payRun.isPending) return <Skeleton />;
  const { run } = payRun;
  if (run === undefined) {
    // "No run yet" and "not yours" are answered alike.
    return isRefusal(payRun.error) ? (
      <>
        <EmptyState headingLevel={2} title={t('empty')} />
        {payRun.mayPrepare && <CalculateButton month={month} rowVersion={null} />}
      </>
    ) : (
      <ErrorState
        title={t('loadFailed')}
        error={payRun.error}
        onRetry={() => void payRun.refetch()}
      />
    );
  }

  const take = (name: PayRunStep, reason?: string) => {
    step.mutate(
      { step: name, rowVersion: run.rowVersion, ...(reason === undefined ? {} : { reason }) },
      {
        onSuccess: () => {
          setReturning(false);
        },
      },
    );
  };

  return (
    <>
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{t(`status.${run.status}`)}</Badge>
        <span>{t('people', { count: run.lineCount })}</span>
        {run.blockedCount > 0 && (
          <Badge tone="danger">{t('blocked', { count: run.blockedCount })}</Badge>
        )}
      </p>
      {!run.rulesVerified && <p role="note">{t('unverified')}</p>}
      {run.returnReason !== null && (
        <p role="note">
          {t('returned')} <bdi>{run.returnReason}</bdi>
        </p>
      )}
      {step.isError && !isReturning && (
        <ErrorState title={t('stepFailed')} error={step.error} headingLevel={2} />
      )}
      <div className="flex flex-wrap gap-2">
        {run.actions.calculate && <CalculateButton month={month} rowVersion={run.rowVersion} />}
        {run.actions.submit && (
          <Button
            disabled={step.isPending || payRun.isMixed}
            onClick={() => {
              take('submit');
            }}
          >
            {t('submit')}
          </Button>
        )}
        {run.actions.approve && (
          <Button
            disabled={step.isPending || payRun.isMixed}
            onClick={() => {
              take('approve');
            }}
          >
            {t('approve')}
          </Button>
        )}
        {run.actions.return && (
          <Button
            variant="secondary"
            disabled={step.isPending || payRun.isMixed}
            onClick={() => {
              step.reset();
              setReturning(true);
            }}
          >
            {t('return.open')}
          </Button>
        )}
      </div>
      <PayLines lines={payRun.lines} />
      {payRun.hasNextPage && (
        <Button
          variant="secondary"
          disabled={payRun.isFetchingNextPage}
          onClick={() => void payRun.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
      {isReturning && (
        <ReturnDialog
          isSaving={step.isPending}
          error={step.error}
          onReturn={(reason) => {
            take('return', reason);
          }}
          onClose={() => {
            setReturning(false);
          }}
        />
      )}
    </>
  );
}
