import type { InspectionNode, StockBalance } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useNames } from '../deliveries/names';
import { MovementDialog, type MovementKind } from './movement-dialog';
import { Movements } from './movements';
import { useMovement, useStockList, useWorkPackages } from './queries';

type Open =
  | { readonly kind: MovementKind; readonly balance: StockBalance; readonly attempt: string }
  | undefined;

/** What the caller's company may see of the goods on site, one card per holder and material. */
export function StockPage() {
  const { t } = useTranslation('siteStock');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const list = useStockList(user, projectId);
  const workPackages = useWorkPackages(user, projectId);
  const movement = useMovement(user, projectId);
  const [open, setOpen] = useState<Open>();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];

  const show = (kind: MovementKind, balance: StockBalance) => {
    movement.reset();
    setOpen({ kind, balance, attempt: crypto.randomUUID() });
  };

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      {list.error && !list.data && (
        <ErrorState
          title={t('loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.isPending && <Skeleton />}
      {list.data && rows.length === 0 && (
        <EmptyState title={t('empty')} description={t('emptyBody')} />
      )}
      {rows.length > 0 && (
        <ul aria-label={t('title')} className="flex flex-col gap-3">
          {rows.map((balance) => (
            <li key={balance.id}>
              <Balance
                balance={balance}
                workPackages={workPackages.data ?? []}
                mayIssue={balance.canIssue && workPackages.data !== undefined}
                onMove={(kind) => {
                  show(kind, balance);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          variant="secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
      {open && (
        <MovementDialog
          kind={open.kind}
          balance={open.balance}
          workPackages={workPackages.data ?? []}
          isBusy={movement.isPending}
          error={movement.error}
          onClose={() => {
            setOpen(undefined);
          }}
          onSave={(change) => {
            movement.mutate(
              { balanceId: open.balance.id, attempt: open.attempt, movement: change },
              {
                onSuccess: () => {
                  setOpen(undefined);
                },
              },
            );
          }}
        />
      )}
    </>
  );
}

function Balance({
  balance,
  workPackages,
  mayIssue,
  onMove,
}: {
  readonly balance: StockBalance;
  readonly workPackages: readonly InspectionNode[];
  readonly mayIssue: boolean;
  readonly onMove: (kind: MovementKind) => void;
}) {
  const { t } = useTranslation('siteStock');
  const { material } = useNames();
  const [isShown, setShown] = useState(false);
  const name = balance.material === null ? t('restricted') : material(balance.material);
  const counts = [
    ['onHand', balance.onHand],
    ['awaiting', balance.awaitingInspection],
    ['quarantined', balance.quarantined],
  ] as const;

  return (
    <Card title={name}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">
          <bdi>{balance.holderName}</bdi>
        </p>
        <dl className="grid grid-cols-3 gap-2">
          {counts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-text-muted">{t(label)}</dt>
              <dd className="text-lg font-medium break-words">
                <bdi dir="ltr">
                  {value} {balance.uom}
                </bdi>
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          {mayIssue && (
            <Button
              size="sm"
              disabled={balance.onHand === 0}
              aria-label={t('issue.label', { material: name })}
              onClick={() => {
                onMove('issue');
              }}
            >
              {t('issue.action')}
            </Button>
          )}
          {balance.canAdjust && (
            <Button
              size="sm"
              variant="secondary"
              aria-label={t('adjust.label', { material: name })}
              onClick={() => {
                onMove('adjust');
              }}
            >
              {t('adjust.action')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={isShown}
            onClick={() => {
              setShown((now) => !now);
            }}
          >
            {t(isShown ? 'hide' : 'show')}
          </Button>
        </div>
        {isShown && <Movements balance={balance} workPackages={workPackages} />}
      </div>
    </Card>
  );
}
