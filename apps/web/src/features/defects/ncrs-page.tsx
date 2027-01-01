import { NCR_SEVERITIES, NCR_STATUSES, type NcrSeverity, type NcrStatus } from '@pm/contracts';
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
import { useNames } from '../quality/names';
import { NodePath } from '../quality/node-path';
import { NcrDialog } from './ncr-dialog';
import { useCreateNcr, useNcrChoices, useNcrList } from './ncr-queries';
import { NCR_TONE, SEVERITY_TONE } from './ncr-tone';

export const NCR_PATH = '/projects/$projectId/ncrs/$ncrId';

/** The non-conformance register: what the caller's company may see, by state and severity. */
export function NcrsPage() {
  const { t } = useTranslation('defects');
  useDocumentTitle(t('ncrs.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const format = useFormatters();
  const { name } = useNames();
  const [status, setStatus] = useState<NcrStatus>();
  const [severity, setSeverity] = useState<NcrSeverity>();
  const [isWriting, setWriting] = useState(false);
  const list = useNcrList(user, projectId, { status, severity });
  const choices = useNcrChoices(user, projectId);
  const create = useCreateNcr(user, projectId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const isFiltered = status !== undefined || severity !== undefined;

  return (
    <>
      <PageHeader
        title={t('ncrs.title')}
        description={t('ncrs.description')}
        actions={
          choices.data?.canCreate && (
            <Button
              onClick={() => {
                create.reset();
                setWriting(true);
              }}
            >
              {t('ncr.new')}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select
          className="w-full max-w-72"
          label={t('snag.status')}
          value={status ?? ''}
          placeholder={t('snags.allStatuses')}
          options={NCR_STATUSES.map((value) => ({ value, label: t(`ncr.state.${value}`) }))}
          onChange={(event) => {
            setStatus(NCR_STATUSES.find((value) => value === event.target.value));
          }}
        />
        <Select
          className="w-full max-w-72"
          label={t('ncr.severity')}
          value={severity ?? ''}
          placeholder={t('ncrs.allSeverities')}
          options={NCR_SEVERITIES.map((value) => ({
            value,
            label: t(`ncr.severityOption.${value}`),
          }))}
          onChange={(event) => {
            setSeverity(NCR_SEVERITIES.find((value) => value === event.target.value));
          }}
        />
      </div>
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('ncrs.loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(isFiltered ? 'ncrs.noMatch' : 'ncrs.emptyTitle')}
          {...(isFiltered ? {} : { description: t('ncrs.emptyBody') })}
        />
      )}
      {rows.length > 0 && (
        <ul
          aria-label={t('ncrs.title')}
          className="rounded-card border border-card-line bg-surface"
        >
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_13rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to={NCR_PATH}
                  params={{ projectId, ncrId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{row.ref}</bdi>
                </Link>
                <Badge tone={NCR_TONE[row.status]}>{t(`ncr.state.${row.status}`)}</Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words">
                  <bdi>{row.category}</bdi>
                </p>
                <p className="text-sm break-words text-text-muted">
                  <NodePath node={row.location} />
                </p>
              </div>
              <div className="flex flex-col items-start gap-1 text-sm text-text-muted">
                <Badge tone={SEVERITY_TONE[row.severity]}>
                  {t(`ncr.severityOption.${row.severity}`)}
                </Badge>
                <p>
                  <bdi>{name(row.responsibleName)}</bdi>
                </p>
                {row.dueAt && <p>{t('snag.dueOn', { date: format.date(new Date(row.dueAt)) })}</p>}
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
          {t('snags.more')}
        </Button>
      )}
      {isWriting && choices.data && (
        <NcrDialog
          choices={choices.data}
          isBusy={create.isPending}
          error={create.error}
          onClose={() => {
            setWriting(false);
          }}
          onSave={(body) => {
            create.mutate(body, {
              onSuccess: (ncrId) => {
                setWriting(false);
                void navigate({ to: NCR_PATH, params: { projectId, ncrId } });
              },
            });
          }}
        />
      )}
    </>
  );
}
