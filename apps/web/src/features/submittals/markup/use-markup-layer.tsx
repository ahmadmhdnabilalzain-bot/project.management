/** What the sheet viewer lays over a file of the revision: tools, marks, keys and the list. */
import type { SheetLayer } from '../../document-control/sheet-layer';
import { ReviewNotes } from './notes';
import { markKeys } from './mark-keys';
import { useMarkup } from './provider';
import { MarkSurface } from './surface';
import { MarkHeader, MarkToolbar } from './toolbar';

export function useMarkupLayer(fileId: string, aspectOf: () => number): SheetLayer | undefined {
  const markup = useMarkup();
  const file = markup?.files.get(fileId);
  // Nothing is laid over a file that has no copy to draw on, or before that is known.
  if (!markup?.isEnabled || !file?.canvasFileId) return undefined;

  return {
    header: (leave) => <MarkHeader fileId={fileId} leave={leave} />,
    toolbar: () => <MarkToolbar fileId={fileId} />,
    overlay: (page) => (
      <MarkSurface key={`${fileId}:${String(page.number)}`} fileId={fileId} page={page} />
    ),
    aside: <ReviewNotes idPrefix="expanded-" />,
    isPanning: markup.tool === 'pan',
    focus: markup.focus?.fileId === fileId ? markup.focus : undefined,
    onKeyDown: markKeys(markup, fileId, aspectOf),
  };
}
