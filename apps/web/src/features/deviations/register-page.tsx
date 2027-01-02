import type { Deviation } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useTitleOf } from '../variations/variation-text';
import { DeviationStatusBadge } from './deviation-text';
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { RECORD_PATH } from './paths';
import { DEVIATION_PERMISSIONS } from './permissions';
import { useDeviationRegister } from './queries';

/** The deviation register: the same rows for every party, and no amount on any of them. */
export function RegisterPage() {
  const { t } = useTranslation('deviations');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const titleOf = useTitleOf();
  const [isCreating, setCreating] = useState(false);
  const register = useDeviationRegister(user, projectId);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];

  const columns: readonly DataTableColumn<Deviation>[] = [
    {
      key: 'ref',
      header: t('column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, deviationId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          {row.ref === null ? t('noRef') : <bdi>{row.ref}</bdi>}
        </Link>
      ),
    },
    { key: 'title', header: t('column.title'), cell: (row) => <bdi>{titleOf(row)}</bdi> },
    {
      key: 'status',
      header: t('column.status'),
      cell: (row) => <DeviationStatusBadge status={row.status} />,
    },
    {
      key: 'severity',
      header: t('column.severity'),
      cell: (row) => t(`severity.${row.severity}`),
    },
    {
      key: 'source',
      header: t('column.source'),
      cell: (row) => t(`source.${row.sourceKind}`),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          can(DEVIATION_PERMISSIONS.create) && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('new')}
            </Button>
          )
        }
      />
      {register.error && (
        <ErrorState
          title={t('errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('title')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={register.isPending}
          emptyState={
            <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
          }
          footer={
            register.hasNextPage && (
              <Button
                variant="secondary"
                size="sm"
                isLoading={register.isFetchingNextPage}
                onClick={() => void register.fetchNextPage()}
              >
                {t('loadMore')}
              </Button>
            )
          }
        />
      )}
      {isCreating && (
        <DraftDialog
          projectId={projectId}
          onClose={() => {
            setCreating(false);
          }}
          onSaved={(saved) => {
            void navigate({ to: RECORD_PATH, params: { projectId, deviationId: saved.id } });
          }}
        />
      )}
    </>
  );
}
