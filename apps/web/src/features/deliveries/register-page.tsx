import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DeliveryForm } from './delivery-form';
import { STANDING_TONE, standingOf } from './names';
import { isRefused, NoAccess } from './no-access';
import {
  type RegisterFilter,
  useCreateDelivery,
  useDeliveryChoices,
  useDeliveryList,
} from './queries';

const FILTERS = ['expected', 'late', 'received', 'cancelled'] as const;

/** The deliveries the caller's company may see, newest first. */
export function RegisterPage() {
  const { t } = useTranslation('deliveries');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const format = useFormatters();
  const [filter, setFilter] = useState<RegisterFilter>('all');
  const [isCreating, setCreating] = useState(false);
  const list = useDeliveryList(user, projectId, filter);
  const choices = useDeliveryChoices(user, projectId);
  const create = useCreateDelivery(user, projectId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const day = (value: string) => format.date(new Date(`${value}T00:00:00+04:00`));

  if (isRefused(list.error)) return <NoAccess />;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          choices.data?.mayCreate && (
            <Button
              onClick={() => {
                create.reset();
                setCreating(true);
              }}
            >
              {t('new')}
            </Button>
          )
        }
      />
      {choices.error && !choices.data && (
        <ErrorState
          title={t('choicesFailed')}
          error={choices.error}
          onRetry={() => void choices.refetch()}
          headingLevel={2}
        />
      )}
      <Select
        className="mb-4 max-w-72"
        label={t('filter')}
        value={filter === 'all' ? '' : filter}
        placeholder={t('all')}
        options={FILTERS.map((value) => ({ value, label: t(`standing.${value}`) }))}
        onChange={(event) => {
          setFilter(FILTERS.find((value) => value === event.target.value) ?? 'all');
        }}
      />
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(filter === 'all' ? 'empty' : 'noMatch')}
          {...(filter === 'all' ? { description: t('emptyBody') } : {})}
        />
      )}
      {rows.length > 0 && (
        <ul aria-label={t('title')} className="rounded-card border border-card-line bg-surface">
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_13rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to="/projects/$projectId/deliveries/$deliveryId"
                  params={{ projectId, deliveryId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{row.ref}</bdi>
                </Link>
                <Badge tone={STANDING_TONE[standingOf(row)]}>
                  {t(`standing.${standingOf(row)}`)}
                </Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words">
                  <bdi>{row.supplierName}</bdi>
                </p>
                <p className="text-sm break-words text-text-muted">
                  <bdi>{row.holderName}</bdi>
                </p>
              </div>
              <div className="text-sm text-text-muted">
                <p>
                  {row.receivedOn
                    ? t('receivedDay', { date: day(row.receivedOn) })
                    : t('expectedDay', { date: day(row.expectedOn) })}
                </p>
                <p>{t('lineCount', { count: row.lineCount })}</p>
                {row.unlinkedCount > 0 && <p>{t('unlinkedCount', { count: row.unlinkedCount })}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          variant="secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
      {isCreating && choices.data && (
        <DeliveryForm
          title={t('new')}
          choices={choices.data}
          isBusy={create.isPending}
          error={create.error}
          onClose={() => {
            setCreating(false);
          }}
          onSave={(body) => {
            create.mutate(body, {
              onSuccess: (deliveryId) => {
                setCreating(false);
                void navigate({
                  to: '/projects/$projectId/deliveries/$deliveryId',
                  params: { projectId, deliveryId },
                });
              },
            });
          }}
        />
      )}
    </>
  );
}
