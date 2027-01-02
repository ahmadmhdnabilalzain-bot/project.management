import type { BoqBillSummary } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, DataTable, EmptyState, ErrorState, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useBills } from './boq-queries';
import { CreateDialog } from './create-dialog';
import { BILL_PATH } from './paths';

/** The bills of quantities of the caller's company on this project. Nobody else's are listed. */
export function RegisterPage() {
  const { t } = useTranslation('boq');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const { data, error, isPending, refetch } = useBills(user, projectId);
  const [isCreating, setCreating] = useState(false);

  const link = (bill: BoqBillSummary) => (
    <Link
      to={BILL_PATH}
      params={{ projectId, billId: bill.id }}
      className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{bill.title}</bdi>
    </Link>
  );

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          data?.canCreate === true && (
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
      <p className="mb-4 text-sm text-text-muted">{t('register.private')}</p>
      {error ? (
        <ErrorState
          title={t('register.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          className="mb-4"
        />
      ) : null}
      {(!error || data) && (
        <DataTable
          caption={t('register.caption')}
          isCaptionHidden
          rows={data?.items ?? []}
          getRowId={(bill) => bill.id}
          isLoading={isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('register.emptyTitle')}
              description={t('register.emptyBody')}
            />
          }
          footer={
            data?.truncated === true && (
              <p className="text-sm text-text-muted">{t('register.truncated')}</p>
            )
          }
          columns={[
            { key: 'title', header: t('register.bill'), cell: link },
            {
              key: 'items',
              header: t('register.items'),
              align: 'end',
              cell: (bill) => <span className="numbers">{bill.itemCount}</span>,
            },
          ]}
        />
      )}
      {isCreating && (
        <CreateDialog
          projectId={projectId}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(bill) => {
            void navigate({ to: BILL_PATH, params: { projectId, billId: bill.id } });
          }}
        />
      )}
    </>
  );
}
