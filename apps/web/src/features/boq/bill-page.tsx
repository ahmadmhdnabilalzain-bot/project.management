import {
  BOQ_CURRENCY,
  type BoqAction,
  type BoqBillDetail,
  type BoqItem,
  type BoqItemPrice,
} from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useBill, useBillItems, useBillPrices } from './boq-queries';
import { BuildUpDialog } from './build-up-dialog';
import { ChangesSection } from './changes-section';
import { CommentsSection } from './comments-section';
import { ImportDialog } from './import-dialog';
import { ItemDialog } from './item-dialog';
import { ItemsTable } from './items-table';
import { useCarry, useMeasuredItems } from './measure/measure-queries';
import { CommandError } from './command-error';
import { REGISTER_PATH } from './paths';
import { PriceDialog } from './price-dialog';
import { ReviewActions } from './review-actions';
import { billGroups } from './sections';
import { STATUS_TONES } from './status';

/** One bill: its items under their sections, and the prices for those who may read them. */
export function BillPage() {
  const projectId = useProjectId() ?? '';
  const { billId = '' }: { billId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useBill(user, projectId, billId);
  const { t } = useTranslation('boq');

  if (data) return <Bill key={data.id} projectId={projectId} bill={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('bill.errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

type Open =
  | { readonly kind: 'add' }
  | { readonly kind: 'items' }
  | { readonly kind: 'prices' }
  | { readonly kind: 'edit' | 'price' | 'rates'; readonly item: BoqItem };

function Bill({ projectId, bill }: { readonly projectId: string; readonly bill: BoqBillDetail }) {
  const { t } = useTranslation('boq');
  useDocumentTitle(bill.title);
  const user = useSignedInUser();
  const may = (action: BoqAction) => bill.actions.includes(action);
  const list = useBillItems(user, projectId, bill.id);
  const prices = useBillPrices(user, projectId, bill.id, may('view_price'));
  const measuredItems = useMeasuredItems(user, projectId, bill.id);
  const carry = useCarry(user, projectId, bill.id);
  const [open, setOpen] = useState<Open>();
  const [done, setDone] = useState('');
  const close = () => {
    setOpen(undefined);
  };
  const byItem = prices.data
    ? new Map<string, BoqItemPrice>(prices.data.prices.map((price) => [price.itemId, price]))
    : undefined;
  const items = list.items ?? [];
  const measured = measuredItems.data?.items.length
    ? {
        projectId,
        byItem: new Map(measuredItems.data.items.map((each) => [each.itemId, each])),
        isCarrying: carry.isPending,
        onUse: may('edit')
          ? (item: BoqItem) => {
              carry.mutate({ itemId: item.id, ifMatch: item.rowVersion });
            }
          : undefined,
      }
    : undefined;
  const openAs = (kind: 'edit' | 'price' | 'rates') => (item: BoqItem) => {
    setOpen({ kind, item });
  };

  const action = (label: string, next: Open, isPrimary = false) => (
    <Button
      variant={isPrimary ? 'primary' : 'secondary'}
      onClick={() => {
        setDone('');
        setOpen(next);
      }}
    >
      {label}
    </Button>
  );

  return (
    <>
      <Link
        to={REGISTER_PATH}
        params={{ projectId }}
        className="inline-flex min-h-6 items-center text-sm text-accent-text underline max-md:min-h-11"
      >
        {t('title')}
      </Link>
      <PageHeader
        title={bill.title}
        actions={
          <span className="flex flex-wrap gap-2">
            {may('import') && action(t('import.items'), { kind: 'items' })}
            {may('edit_price') && action(t('import.prices'), { kind: 'prices' })}
            {may('edit') && action(t('item.add'), { kind: 'add' }, true)}
            <ReviewActions projectId={projectId} bill={bill} />
          </span>
        }
      />
      <p className="mb-2 flex flex-wrap items-center gap-x-3">
        <Badge tone={STATUS_TONES[bill.status]}>{t(`status.${bill.status}`)}</Badge>
        <span className="text-sm text-text-muted">
          {t('comments.revision', { number: bill.revisionNo })}
        </span>
      </p>
      {carry.error !== null && <CommandError error={carry.error} />}
      {bill.returned && <Returned returned={bill.returned} />}
      <p role="status" className="mb-2 text-sm">
        {done}
      </p>
      {list.error || prices.error ? (
        <ErrorState
          title={t('bill.errorTitle')}
          error={list.error ?? prices.error}
          onRetry={() => void Promise.all([list.refetch(), prices.refetch()])}
          className="mb-4"
        />
      ) : null}
      {list.isPending ? (
        <Skeleton />
      ) : items.length === 0 && bill.sections.length === 0 ? (
        <EmptyState
          headingLevel={2}
          title={t('bill.emptyTitle')}
          description={t('bill.emptyBody')}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {billGroups(bill.sections, items).map((group) => (
            <ItemsTable
              key={group.section?.id ?? 'loose'}
              caption={
                group.section
                  ? `${group.section.code} ${group.section.title}`.trim()
                  : t('bill.items')
              }
              items={group.items}
              prices={byItem}
              priced={prices.data}
              onEdit={may('edit') ? openAs('edit') : undefined}
              onPrice={may('edit_price') ? openAs('price') : undefined}
              // The working prices are the owner's alone, and so is what they are built from.
              onBuildUp={prices.data?.basis === 'working' ? openAs('rates') : undefined}
              measured={measured}
            />
          ))}
        </div>
      )}
      {prices.data && (
        <>
          <Total
            label={t(prices.data.basis === 'agreed' ? 'price.sentTotal' : 'price.total')}
            totalMinor={prices.data.totalMinor}
          />
          {prices.data.agreedTotalMinor !== null && (
            <Total label={t('price.sentTotal')} totalMinor={prices.data.agreedTotalMinor} />
          )}
        </>
      )}
      {bill.revisionNo > 1 && <ChangesSection projectId={projectId} bill={bill} />}
      <CommentsSection projectId={projectId} bill={bill} items={items} />
      {(open?.kind === 'add' || open?.kind === 'edit') && (
        <ItemDialog
          projectId={projectId}
          billId={bill.id}
          item={open.kind === 'edit' ? open.item : undefined}
          sections={bill.sections}
          onClose={close}
        />
      )}
      {open?.kind === 'price' && (
        <PriceDialog
          projectId={projectId}
          billId={bill.id}
          item={open.item}
          price={byItem?.get(open.item.id)}
          onClose={close}
        />
      )}
      {open?.kind === 'rates' && (
        <BuildUpDialog
          projectId={projectId}
          billId={bill.id}
          item={open.item}
          mayEdit={may('edit_price') && bill.status === 'draft'}
          onClose={close}
        />
      )}
      {(open?.kind === 'items' || open?.kind === 'prices') && (
        <ImportDialog
          projectId={projectId}
          billId={bill.id}
          what={open.kind}
          onClose={close}
          onDone={setDone}
        />
      )}
    </>
  );
}

function Returned({ returned }: { readonly returned: NonNullable<BoqBillDetail['returned']> }) {
  const { t } = useTranslation('boq');
  return (
    <section aria-labelledby="boq-returned" className="mb-4 rounded-md border border-border p-3">
      <h2 id="boq-returned" className="font-medium">
        {t(`returned.by.${returned.by}`)}: {t(`review.outcomes.${returned.outcome}`)}
      </h2>
      {returned.reason !== null && (
        <p dir="auto" className="mt-1 text-sm whitespace-pre-line">
          {returned.reason}
        </p>
      )}
    </section>
  );
}

/** The total comes as digits, as it may pass the numbers a browser holds exactly. */
function Total({ label, totalMinor }: { readonly label: string; readonly totalMinor: string }) {
  const { locale } = useFormatters();
  const digits = totalMinor.padStart(3, '0');
  const total = new Intl.NumberFormat(locale, { style: 'currency', currency: BOQ_CURRENCY }).format(
    `${digits.slice(0, -2)}.${digits.slice(-2)}` as `${number}`,
  );
  return (
    <p className="mt-4 text-end font-medium">
      {label} <span className="numbers">{total}</span>
    </p>
  );
}
