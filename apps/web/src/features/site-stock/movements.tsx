import type { InspectionNode, StockBalance } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useNames } from '../deliveries/names';
import { useStockLedger } from './queries';

/** Every movement of one balance, newest first. */
export function Movements({
  balance,
  workPackages,
}: {
  readonly balance: StockBalance;
  readonly workPackages: readonly InspectionNode[];
}) {
  const { t } = useTranslation('siteStock');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const format = useFormatters();
  const { path } = useNames();
  const ledger = useStockLedger(user, projectId, balance.id);

  if (ledger.error && !ledger.data) {
    return (
      <ErrorState
        title={t('movementsFailed')}
        error={ledger.error}
        onRetry={() => void ledger.refetch()}
        headingLevel={3}
      />
    );
  }
  if (!ledger.data) return <Skeleton />;
  const rows = ledger.data.pages.flatMap((page) => page.items);
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-divider border-t border-divider">
        {rows.map((row) => {
          const node = workPackages.find((one) => one.id === row.wbsNodeId);
          return (
            <li key={row.id} className="py-2 text-sm">
              <p className="flex justify-between gap-3">
                <span>
                  {format.date(new Date(`${row.occurredOn}T00:00:00+04:00`))} ·{' '}
                  {row.adjustmentKind ? t(`kinds.${row.adjustmentKind}`) : t(`types.${row.type}`)}
                </span>
                <bdi dir="ltr" className="font-medium">
                  {row.quantity > 0 ? '+' : ''}
                  {row.quantity} {balance.uom}
                </bdi>
              </p>
              {node && <p className="break-words text-text-muted">{path(node)}</p>}
              {row.reason && (
                <p className="break-words text-text-muted">
                  <bdi>{row.reason}</bdi>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {ledger.hasNextPage && (
        <Button
          variant="secondary"
          disabled={ledger.isFetchingNextPage}
          onClick={() => void ledger.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
    </div>
  );
}
