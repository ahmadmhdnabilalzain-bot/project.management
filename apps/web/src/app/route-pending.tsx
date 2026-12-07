import { useTranslation } from 'react-i18next';
import { Skeleton } from '../components/ui';

/** Shown while a route's code or loader is pending. Announces "Loading" once and keeps the layout steady. */
export function RoutePending() {
  const { t } = useTranslation('common');
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">{t('loading')}</span>
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
