import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, PHONE_QUERY, Skeleton, useMediaQuery } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useSheetLink } from './drawing-queries';
import { DOWNLOAD_PERMISSION, isRefusal, refusalKey } from './file-access';
import { SheetRefusedError } from './sheet-source';
import { Statement } from './sheet-statement';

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

function LinkedSheet({ projectId, drawing, revision }: SheetPanelProps) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const link = useSheetLink(user, projectId, drawing.id, revision);

  const refusal = t(refusalKey(revision));
  /** For a link that expired while the sheet was open. */
  const renewUrl = async (): Promise<string> => {
    const next = await link.refetch();
    if (next.error && isRefusal(next.error)) throw new SheetRefusedError('The link was refused.');
    if (next.error || !next.data) throw next.error ?? new Error('No new link.');
    return next.data.url;
  };

  if (link.error && isRefusal(link.error)) return <Statement>{refusal}</Statement>;
  // A later failure to renew leaves the sheet, with its page and zoom; the viewer offers a retry.
  if (!link.data) {
    return link.error ? (
      <ErrorState
        title={t('viewer.failed')}
        error={link.error}
        onRetry={() => void link.refetch()}
      />
    ) : (
      <Skeleton />
    );
  }
  if (link.data.contentType !== 'application/pdf') {
    return <Statement>{t('viewer.notPdf', { name: link.data.filename })}</Statement>;
  }
  return (
    <Suspense fallback={<Skeleton />}>
      <SheetViewer
        url={link.data.url}
        renewUrl={renewUrl}
        refusal={refusal}
        // The name of the sheet says what the red strip says.
        label={t(revision.container === 'archived' ? 'viewer.labelSuperseded' : 'viewer.label', {
          ref: drawing.ref,
          code: revision.code,
        })}
      />
    </Suspense>
  );
}
