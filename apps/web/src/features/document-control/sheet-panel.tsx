import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  ErrorState,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useSheetLink } from './drawing-queries';
import { DOWNLOAD_PERMISSION, isRefusal } from './file-access';

/** The PDF library is its own chunk, fetched only when a sheet is shown. */
const SheetViewer = lazy(async () => ({ default: (await import('./sheet-viewer')).SheetViewer }));

interface SheetPanelProps {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision;
}

/** The sheet of the revision shown, or a plain statement of why there is none. */
export function SheetPanel(props: SheetPanelProps) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const isPhone = useMediaQuery(PHONE_QUERY);
  // A dense sheet is slow on a phone (design §8), so there it is drawn only when asked for. Once
  // shown it stays: narrowing the window must not throw away the page and zoom.
  const [isShown, setShown] = useState(!isPhone);
  if (!isPhone && !isShown) setShown(true);

  if (!can(DOWNLOAD_PERMISSION)) return <Statement>{t('drawing.downloadRefused')}</Statement>;
  if (!isShown) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setShown(true);
        }}
      >
        {t('viewer.show')}
      </Button>
    );
  }
  return <LinkedSheet {...props} />;
}

function Statement({ children }: { readonly children: string }) {
  return (
    <Card className="grid min-h-48 place-items-center text-center text-text-muted">{children}</Card>
  );
}

function LinkedSheet({ projectId, drawing, revision }: SheetPanelProps) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const link = useSheetLink(user, projectId, drawing.id, revision.id);

  if (link.error && isRefusal(link.error)) {
    return <Statement>{t('drawing.downloadRefused')}</Statement>;
  }
  if (link.error) {
    return (
      <ErrorState
        title={t('viewer.failed')}
        error={link.error}
        onRetry={() => void link.refetch()}
      />
    );
  }
  if (!link.data) return <Skeleton />;
  if (link.data.contentType !== 'application/pdf') {
    return <Statement>{t('viewer.notPdf', { name: link.data.filename })}</Statement>;
  }
  return (
    <Suspense fallback={<Skeleton />}>
      <SheetViewer
        url={link.data.url}
        label={t('viewer.label', { ref: drawing.ref, code: revision.code })}
      />
    </Suspense>
  );
}
