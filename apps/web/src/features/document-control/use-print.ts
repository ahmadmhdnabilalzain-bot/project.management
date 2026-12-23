import { printDrawingRevisionRoute } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useApiClient } from '../../api/api-client-context';

/** Making a copy reads and marks the whole drawing, which takes longer than other calls. */
const PRINT_TIMEOUT_MS = 90_000;

export interface PrintCopy {
  /** Lives as long as the page shows it. */
  readonly url: string;
  readonly sheetMm: string | null;
  readonly hasStrip: boolean;
}

/** Puts the PDF in a frame nobody sees and asks the browser to print that frame. */
function openPrintWindow(url: string): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.title = 'print';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;inline-size:0;block-size:0;border:0';
  frame.addEventListener('load', () => {
    // A browser that will not print a PDF in a frame leaves the link beside the button.
    frame.contentWindow?.print();
  });
  frame.src = url;
  document.body.append(frame);
  return frame;
}

export function usePrint(projectId: string, drawingId: string) {
  const api = useApiClient();
  const shown = useRef<{ url: string; frame: HTMLIFrameElement } | undefined>(undefined);
  const discard = () => {
    if (shown.current === undefined) return;
    shown.current.frame.remove();
    URL.revokeObjectURL(shown.current.url);
    shown.current = undefined;
  };
  useEffect(() => discard, []);
  return useMutation({
    mutationFn: async (revisionId: string): Promise<PrintCopy> => {
      const { blob, headers } = await api.file(printDrawingRevisionRoute, {
        params: { projectId, drawingId, revisionId },
        timeoutMs: PRINT_TIMEOUT_MS,
      });
      discard();
      const url = URL.createObjectURL(blob);
      shown.current = { url, frame: openPrintWindow(url) };
      return {
        url,
        sheetMm: headers.get('x-pm-print-sheet-mm'),
        hasStrip: Number(headers.get('x-pm-print-strip-pages')) > 0,
      };
    },
  });
}
