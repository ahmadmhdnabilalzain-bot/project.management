import type { Variation } from '@pm/contracts';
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
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { RECORD_PATH } from './paths';
import { VARIATION_PERMISSIONS } from './permissions';
import { useVariationRegister } from './queries';
import { StatusBadge, useTitleOf } from './variation-text';

/** The variation register: the same rows for every party, and no amount on any of them. */
export function RegisterPage() {
  const { t } = useTranslation('variations');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const format = useFormatters();
  const titleOf = useTitleOf();
  const [isCreating, setCreating] = useState(false);
  const register = useVariationRegister(user, projectId);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];

  const columns: readonly DataTableColumn<Variation>[] = [
    {
      key: 'ref',
      header: t('column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, variationId: row.id }}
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
      cell: (row) => <StatusBadge status={row.status} />,
    },
    { key: 'cause', header: t('column.cause'), cell: (row) => t(`cause.${row.cause}`) },
    {
      key: 'days',
      header: t('column.days'),
      cell: (row) =>
        row.timeEffectDaysClaimed === null ? '–' : format.number(row.timeEffectDaysClaimed),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          can(VARIATION_PERMISSIONS.create) && (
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
          caption={t('tableCaption')}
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
            void navigate({ to: RECORD_PATH, params: { projectId, variationId: saved.id } });
          }}
        />
      )}
    </>
  );
}
