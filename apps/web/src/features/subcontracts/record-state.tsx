import { ApiError } from '../../api/errors';
import { ErrorState, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';

/** What one record shows while it is not there yet. Hidden and missing look the same. */
export function RecordState({
  error,
  title,
  onRetry,
}: {
  readonly error: unknown;
  readonly title: string;
  readonly onRetry: () => void;
}) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) return <ErrorState title={title} error={error} onRetry={onRetry} />;
  return <Skeleton />;
}
