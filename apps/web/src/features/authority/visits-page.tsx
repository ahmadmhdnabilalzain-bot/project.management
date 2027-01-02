import {
  AUTHORITY_VISIT_STATUSES,
  type AuthorityChoices,
  type AuthorityVisit,
  type AuthorityVisitStatus,
} from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { NodePath } from '../quality/node-path';
import { useAuthorityCommand } from './commands';
import { FormDialog } from './form-dialog';
import { useAuthorityNames, VISIT_TONE } from './names';
import { REGISTER_PATH, VISIT_PATH } from './paths';
import { useChoices, useVisits } from './queries';
import { useNames } from '../quality/names';
import { requestBody, requestFields } from './request-form';
import { useVisitWhen } from './visit-when';

/** The visits of the authorities: a calendar read as a list, soonest first. */
export function VisitsPage() {
  const { t } = useTranslation('authority');
  useDocumentTitle(t('visits.title'));
  const projectId = useProjectId() ?? '';
  const { path } = useNames();
  const user = useSignedInUser();
  const navigate = useNavigate();
  const [status, setStatus] = useState<AuthorityVisitStatus>();
  const [isCreating, setCreating] = useState(false);
  const list = useVisits(user, projectId, status);
  const choices = useChoices(user, projectId);
  const command = useAuthorityCommand(user, projectId);
  const rows = (list.data?.pages ?? []).flatMap((page) => page.items).sort(byDate);

  return (
    <>
      <PageHeader
        title={t('visits.title')}
        description={t('visits.description')}
        actions={
          <>
            <Link to={REGISTER_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
              {t('registerLink')}
            </Link>
            {list.data?.pages[0]?.mayCreate && choices.data && (
              <Button
                onClick={() => {
                  command.reset();
                  setCreating(true);
                }}
              >
                {t('visits.new')}
              </Button>
            )}
          </>
        }
      />
      <Select
        className="mb-4 max-w-72"
        label={t('visits.status')}
        value={status ?? ''}
        placeholder={t('visits.all')}
        options={AUTHORITY_VISIT_STATUSES.map((value) => ({
          value,
          label: t(`visit.${value}`),
        }))}
        onChange={(event) => {
          setStatus(AUTHORITY_VISIT_STATUSES.find((value) => value === event.target.value));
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
        <EmptyState headingLevel={2} title={t(status ? 'visits.noMatch' : 'visits.emptyTitle')} />
      )}
      {rows.length > 0 && <Rows rows={rows} projectId={projectId} choices={choices.data} />}
      {list.hasNextPage && (
        <div className="mt-3 flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            isLoading={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {t('visits.loadMore')}
          </Button>
        </div>
      )}
      {isCreating && choices.data && (
        <FormDialog
          title={t('visits.new')}
          fields={requestFields(t, choices.data, path)}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setCreating(false);
          }}
          onSave={(values) => {
            command.mutate(
              { kind: 'request', body: requestBody(values) },
              {
                onSuccess: (inspectionId) => {
                  setCreating(false);
                  if (inspectionId) {
                    void navigate({ to: VISIT_PATH, params: { projectId, inspectionId } });
                  }
                },
              },
            );
          }}
        />
      )}
    </>
  );
}

const startOf = (visit: AuthorityVisit) => visit.scheduledStart ?? visit.windowStart ?? '';
/** Dated visits in the order they happen; those without a date first, as they need one. */
const byDate = (a: AuthorityVisit, b: AuthorityVisit) => startOf(a).localeCompare(startOf(b));

function Rows({
  rows,
  projectId,
  choices,
}: {
  readonly rows: readonly AuthorityVisit[];
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t } = useTranslation('authority');
  const { authority, visitType, place } = useAuthorityNames(choices);
  const when = useVisitWhen();
  return (
    <ul aria-label={t('visits.title')} className="rounded-card border border-card-line bg-surface">
      {rows.map((row) => {
        const node = place(row.locationNodeId);
        return (
          <li
            key={row.id}
            className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_14rem]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
              <Link
                to={VISIT_PATH}
                params={{ projectId, inspectionId: row.id }}
                className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
              >
                <bdi>{row.ref}</bdi>
              </Link>
              <Badge tone={VISIT_TONE[row.status]}>{t(`visit.${row.status}`)}</Badge>
            </div>
            <div className="min-w-0">
              <p className="break-words">
                {visitType(row.inspectionType)} · <bdi>{authority(row.authorityKey)}</bdi>
              </p>
              <p className="text-sm break-words text-text-muted">
                {node && <NodePath node={node} />}
              </p>
            </div>
            <div className="text-sm text-text-muted">
              <p>{when(row)}</p>
              {row.result && <p>{t(`result.${row.result}`)}</p>}
              {row.openActionCount > 0 && (
                <p>{t('count.openActions', { count: row.openActionCount })}</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
