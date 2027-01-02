/**
 * Where the camera of a phone lands after reading a printed code. The server says which drawing it
 * is, for those who may view it; the drawing's own page then says whether that revision is current.
 */
import { scanDrawingCodeRoute, type DrawingScan } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { unexpectedAnswer } from '../../api/answers';
import { ApiError } from '../../api/errors';
import { buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';

function useScan(token: string) {
  const client = useApiClient();
  const { userId, organisationId } = useSignedInUser();
  return useQuery({
    // Asked afresh on every visit: what a person may open can change between two scans.
    queryKey: ['drawing-scan', userId, organisationId, token],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<DrawingScan> => {
      const { data, status } = await client.call(scanDrawingCodeRoute, {
        signal,
        body: { token },
      });
      if (!('revisionId' in data)) {
        throw unexpectedAnswer(scanDrawingCodeRoute.operationId, status);
      }
      return data;
    },
  });
}

function NothingToOpen() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('scan.noneTitle'));
  return (
    <>
      <PageHeader title={t('scan.noneTitle')} description={t('scan.noneBody')} />
      <Link to="/" className={buttonStyles('primary')}>
        {t('scan.home')}
      </Link>
    </>
  );
}

export function ScanPage() {
  const { token = '' }: { token?: string } = useParams({ strict: false });
  const { t } = useTranslation('document-control');
  const { data, error, refetch } = useScan(token);

  if (data) {
    return (
      <Navigate
        to="/projects/$projectId/document-control/drawings/$drawingId"
        params={{ projectId: data.projectId, drawingId: data.drawingId }}
        search={{ rev: data.revisionId }}
        replace
      />
    );
  }
  // One answer for a code nobody has and a drawing that is not the reader's.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NothingToOpen />;
  }
  if (error) {
    return <ErrorState title={t('scan.errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}
