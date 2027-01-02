import type { EotClaim } from '@pm/contracts';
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
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useTitleOf } from '../variations/variation-text';
import { ClaimStatusBadge } from './claim-text';
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { RECORD_PATH } from './paths';
import { EOT_PERMISSIONS } from './permissions';
import { useClaimRegister } from './queries';

/** The register of claims for time: the same rows for every party, days and no amount. */
export function RegisterPage() {
  const { t } = useTranslation('eot');
  useDocumentTitle(t('title'));
  const format = useFormatters();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const titleOf = useTitleOf();
  const [isCreating, setCreating] = useState(false);
  const register = useClaimRegister(user, projectId);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];

  const columns: readonly DataTableColumn<EotClaim>[] = [
    {
      key: 'ref',
      header: t('column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, eotClaimId: row.id }}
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
      cell: (row) => <ClaimStatusBadge status={row.status} />,
    },
    { key: 'cause', header: t('column.cause'), cell: (row) => t(`cause.${row.causeParty}`) },
    {
      key: 'days',
      header: t('column.days'),
      cell: (row) => (row.daysClaimed === null ? '–' : format.number(row.daysClaimed)),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          can(EOT_PERMISSIONS.create) && (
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
            void navigate({ to: RECORD_PATH, params: { projectId, eotClaimId: saved.id } });
          }}
        />
      )}
    </>
  );
}
