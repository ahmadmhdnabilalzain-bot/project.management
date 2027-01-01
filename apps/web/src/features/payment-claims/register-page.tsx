import type { PaymentClaim } from '@pm/contracts';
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
import { companyName, Delay, StageBadge, useDay, useHolderName } from './claim-text';
import { CreateDialog } from './create-dialog';
import { CLAIM_PATH } from './paths';
import { CLAIM_PERMISSIONS } from './permissions';
import { useClaimRegister } from './queries';

/** The payment claims the company may see: stage, due date, delay and who holds each. */
export function RegisterPage() {
  const { t, i18n } = useTranslation('payment-claims');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const day = useDay();
  const holderName = useHolderName();
  const navigate = useNavigate();
  const [isCreating, setCreating] = useState(false);
  const { data, error, refetch, isPending } = useClaimRegister(user, projectId);
  const rows = data?.items ?? [];
  const late = rows.filter((claim) => claim.daysLate > 0).length;

  const columns: readonly DataTableColumn<PaymentClaim>[] = [
    {
      key: 'claim',
      header: t('column.claim'),
      cell: (row) => (
        <Link
          to={CLAIM_PATH}
          params={{ projectId, claimId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          <bdi>{t('claimRef', { contract: row.contractReference, number: row.claimNo })}</bdi>
        </Link>
      ),
    },
    {
      key: 'contractor',
      header: t('column.contractor'),
      cell: (row) => <bdi>{companyName(row.contractor, i18n.resolvedLanguage)}</bdi>,
      className: 'max-md:hidden',
    },
    {
      key: 'period',
      header: t('column.period'),
      cell: (row) => t('period', { from: day(row.periodFrom), to: day(row.periodTo) }),
      className: 'max-lg:hidden',
    },
    { key: 'stage', header: t('column.stage'), cell: (row) => <StageBadge stage={row.stage} /> },
    {
      key: 'heldBy',
      header: t('column.heldBy'),
      cell: (row) => <bdi>{holderName(row.holder)}</bdi>,
    },
    {
      key: 'due',
      header: t('column.due'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-x-2">
          {row.dueOn === null ? '–' : day(row.dueOn)}
          <Delay days={row.daysLate} />
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          can(CLAIM_PERMISSIONS.create) && (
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
      {error && (
        <ErrorState
          title={t('errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          className="mb-4"
        />
      )}
      {late > 0 && <p className="mb-4 font-medium">{t('lateCount', { count: late })}</p>}
      {(!error || rows.length > 0) && (
        <DataTable
          caption={t('tableCaption')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={isPending}
          emptyState={
            <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
          }
          footer={data?.truncated && <p className="text-sm text-text-muted">{t('truncated')}</p>}
        />
      )}
      {isCreating && (
        <CreateDialog
          projectId={projectId}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(claim) => {
            void navigate({ to: CLAIM_PATH, params: { projectId, claimId: claim.id } });
          }}
        />
      )}
    </>
  );
}
