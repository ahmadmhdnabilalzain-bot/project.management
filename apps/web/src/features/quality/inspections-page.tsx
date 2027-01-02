import { INSPECTION_STATUSES, type InspectionStatus } from '@pm/contracts';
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
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ChoicesError } from './choices-error';
import { useInspectionKind } from './kind';
import { attemptRef, STATUS_TONE, useNames } from './names';
import { NodePath } from './node-path';
import { useCreateInspection, useInspectionChoices, useInspectionList } from './queries';
import { RequestDialog } from './request-dialog';
import { useSlotTime } from './slot-time';
import { NotFoundPage } from '../../routes/not-found-page';

/** The requests of one kind that the caller's company may see, newest first. */
export function InspectionsPage() {
  const { t } = useTranslation('quality');
  const { words, recordTo, newTitle } = useInspectionKind();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const slotTime = useSlotTime();
  const { name } = useNames();
  const [status, setStatus] = useState<InspectionStatus>();
  const [isCreating, setCreating] = useState(false);
  const list = useInspectionList(user, projectId, status);
  useRefusableTitle(t(`${words}.title`), list.error);
  const choices = useInspectionChoices(user, projectId);
  const create = useCreateInspection(user, projectId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];

  const openRecord = (inspectionId: string) =>
    navigate({ to: recordTo, params: { projectId, inspectionId } });

  if (isRefusal(list.error)) return <NotFoundPage />;

  return (
    <>
      <PageHeader
        title={t(`${words}.title`)}
        description={t(`${words}.description`)}
        actions={
          choices.data?.canCreate && (
            <Button
              onClick={() => {
                create.reset();
                setCreating(true);
              }}
            >
              {t('inspection.new')}
            </Button>
          )
        }
      />
      <ChoicesError choices={choices} />
      <Select
        className="mb-4 max-w-72"
        label={t('inspection.status')}
        value={status ?? ''}
        placeholder={t('inspection.allStatuses')}
        options={INSPECTION_STATUSES.map((value) => ({
          value,
          label: t(`inspection.state.${value}`),
        }))}
        onChange={(event) => {
          setStatus(INSPECTION_STATUSES.find((value) => value === event.target.value));
        }}
      />
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('inspection.loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(status ? `${words}.noMatch` : `${words}.emptyTitle`)}
          {...(status ? {} : { description: t(`${words}.emptyBody`) })}
        />
      )}
      {rows.length > 0 && (
        <ul
          aria-label={t(`${words}.title`)}
          className="rounded-card border border-card-line bg-surface"
        >
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_13rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to={recordTo}
                  params={{ projectId, inspectionId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{attemptRef(row.ref, row.attemptNo)}</bdi>
                </Link>
                <Badge tone={STATUS_TONE[row.status]}>{t(`inspection.state.${row.status}`)}</Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words">
                  <NodePath node={row.location} />
                </p>
                <p className="text-sm break-words text-text-muted">
                  <NodePath node={row.workPackage} />
                </p>
              </div>
              <div className="text-sm text-text-muted">
                <p>
                  <bdi>{name(row.ownerName)}</bdi>
                </p>
                <p>{row.scheduledFor ? slotTime(row.scheduledFor) : t('inspection.noTime')}</p>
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
          {t(`${words}.more`)}
        </Button>
      )}
      {isCreating && choices.data && (
        <RequestDialog
          title={t(newTitle)}
          choices={choices.data}
          isBusy={create.isPending}
          error={create.error}
          onClose={() => {
            setCreating(false);
          }}
          onSave={({ notes, ...body }) => {
            create.mutate(typeof notes === 'string' ? { ...body, notes } : body, {
              onSuccess: (id) => {
                setCreating(false);
                void openRecord(id);
              },
            });
          }}
        />
      )}
    </>
  );
}
