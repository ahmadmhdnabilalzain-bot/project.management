import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { EventsCard } from './events-card';
import { MobilisationCard } from './mobilisation-card';
import { useContractHeader, useTerms } from './queries';
import { MoneyCard, PeriodsCard } from './term-cards';

/** The periods, money terms, events and mobilisation checklist of one contract. */
export function TermsPage() {
  const { t } = useTranslation('commercial-terms');
  useDocumentTitle(t('terms.pageTitle'));
  const projectId = useProjectId() ?? '';
  const { contractId = '' }: { contractId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const can = useCan();
  const contract = useContractHeader(user, projectId, contractId);
  // The server says whether the reader is a party, and whether the money is theirs to see.
  const terms = useTerms(user, projectId, contractId);
  const error = contract.error ?? terms.error;

  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error && (!contract.data || !terms.data)) {
    return (
      <ErrorState
        title={t('terms.errorTitle')}
        error={error}
        onRetry={() => {
          void contract.refetch();
          void terms.refetch();
        }}
      />
    );
  }
  if (!contract.data || !terms.data) return <Skeleton />;

  const { reference } = contract.data;
  const contractPath = `/projects/${projectId}/contracts/${contractId}`;
  return (
    <>
      <PageHeader
        title={t('terms.title', { reference })}
        breadcrumbs={[{ label: reference, to: contractPath }, { label: t('terms.pageTitle') }]}
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <PeriodsCard projectId={projectId} contractId={contractId} />
        <div className="flex min-w-0 flex-col gap-4">
          {terms.data.showsMoney && (
            <MoneyCard projectId={projectId} contractId={contractId} canAdd={terms.data.canAdd} />
          )}
          {can('contract_event:view') && (
            <EventsCard projectId={projectId} contractId={contractId} />
          )}
          {can('mobilisation:view') && (
            <MobilisationCard projectId={projectId} contractId={contractId} />
          )}
        </div>
      </div>
    </>
  );
}
