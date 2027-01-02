import { PTW_STATUSES, type PtwStatus } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useProjectId } from '../../shell/use-project-id';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { useSlotTime } from '../quality/slot-time';
import { PermitDialog } from './permit-dialog';
import { PERMIT_PATH, STATUS_TONE, useCompanyName } from './permit-names';
import { useCreatePermit, usePermitChoices, usePermitList } from './permit-queries';

/** The permits the caller's company may see, newest first. */
export function PermitsPage() {
  const { t } = useTranslation('hse');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const slotTime = useSlotTime();
  const companyName = useCompanyName();
  const [status, setStatus] = useState<PtwStatus>();
  const [isCreating, setCreating] = useState(false);
  const list = usePermitList(user, projectId, status);
  useRefusableTitle(t('permits.title'), list.error);
  const choices = usePermitChoices(user, projectId);
  const create = useCreatePermit(user, projectId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];

  if (isRefusal(list.error)) return <NotFoundPage />;

  return (
    <>
      <PageHeader
        title={t('permits.title')}
        description={t('permits.description')}
        actions={
          choices.data?.canCreate && (
            <Button
              onClick={() => {
                create.reset();
                setCreating(true);
              }}
            >
              {t('permit.new')}
            </Button>
          )
        }
      />
      <Select
        className="mb-4 max-w-72"
        label={t('permit.status')}
        value={status ?? ''}
        placeholder={t('permit.allStatuses')}
        options={PTW_STATUSES.map((value) => ({ value, label: t(`permit.state.${value}`) }))}
        onChange={(event) => {
          setStatus(PTW_STATUSES.find((value) => value === event.target.value));
        }}
      />
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('permits.loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(status ? 'permits.noMatch' : 'permits.emptyTitle')}
          {...(status ? {} : { description: t('permits.emptyBody') })}
        />
      )}
      {rows.length > 0 && (
        <ul
          aria-label={t('permits.title')}
          className="rounded-card border border-card-line bg-surface"
        >
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_16rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to={PERMIT_PATH}
                  params={{ projectId, permitId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{row.ref}</bdi>
                </Link>
                <Badge tone={STATUS_TONE[row.status]}>{t(`permit.state.${row.status}`)}</Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words">{t(`permit.kind.${row.type}`)}</p>
                <p className="text-sm break-words text-text-muted">
                  <bdi>{companyName(row.holderName)}</bdi>
                </p>
              </div>
              <div className="text-sm text-text-muted">
                <p>{t('permit.startsAt', { time: slotTime(row.validFrom) })}</p>
                <p>{t('permit.endsAt', { time: slotTime(row.validTo) })}</p>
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
          {t('permits.more')}
        </Button>
      )}
      {isCreating && choices.data && (
        <PermitDialog
          choices={choices.data}
          isBusy={create.isPending}
          error={create.error}
          onClose={() => {
            setCreating(false);
          }}
          onSave={(body) => {
            create.mutate(body, {
              onSuccess: (permitId) => {
                setCreating(false);
                void navigate({ to: PERMIT_PATH, params: { projectId, permitId } });
              },
            });
          }}
        />
      )}
    </>
  );
}
