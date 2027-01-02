import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, PHONE_QUERY, Skeleton, useMediaQuery } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSheetLink } from './drawing-queries';
import { isRefusal, refusalKey } from './file-access';
import { SheetRefusedError } from './sheet-source';
import type { SheetLayer } from './sheet-layer';
import { Statement } from './sheet-statement';

/** The PDF library is its own chunk, fetched only when a sheet is shown. */
const SheetViewer = lazy(async () => ({ default: (await import('./sheet-viewer')).SheetViewer }));

export interface SheetPanelProps {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision;
  /** What lies on top of the sheet, such as pins. */
  readonly layer?: SheetLayer | undefined;
}

/** The sheet of the revision shown, or a plain statement of why there is none. */
export function SheetPanel(props: SheetPanelProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  // A dense sheet is slow on a phone (design §8), so there it is drawn only when asked for. Once
  // shown it stays: narrowing the window must not throw away the page and zoom.
  const [isShown, setShown] = useState(!isPhone);
  // Also when something on the sheet was asked for, such as a pin from its list.
  const isWanted = props.layer?.focus !== undefined || props.layer?.keysWanted !== undefined;
  if ((!isPhone || isWanted) && !isShown) setShown(true);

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

function LinkedSheet({ projectId, drawing, revision, layer }: SheetPanelProps) {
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
        layer={layer}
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
