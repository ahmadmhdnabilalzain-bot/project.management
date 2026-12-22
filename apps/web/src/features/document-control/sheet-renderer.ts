import { getDocument, GlobalWorkerOptions, PDFDataRangeTransport, version } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createSheetSource, type SheetSource } from './sheet-source';

GlobalWorkerOptions.workerSrc = workerUrl;

/** A canvas larger than this on either side costs more memory than a phone or laptop should give. */
const MAX_CANVAS_SIDE = 4096;
/** The first read, and the size of the later ones. */
export const SHEET_CHUNK = 65_536;

/** Served by the `pm-pdfjs-assets` Vite plugin. */
const assets = (folder: string): string =>
  new URL(`/assets/pdfjs-${version}/${folder}/`, window.location.origin).href;

export interface SheetRender {
  readonly done: Promise<void>;
  cancel(): void;
}

export interface Sheet {
  readonly pageCount: number;
  /** Draws a page `cssWidth` wide, sharp on the screen it is on. */
  render(page: number, canvas: HTMLCanvasElement, cssWidth: number): SheetRender;
  destroy(): void;
}

export interface SheetHooks {
  /** A new signed link for the same file. */
  readonly renewUrl: () => Promise<string>;
  /** A later read failed: the sheet cannot be drawn any further. */
  readonly onFailure: (error: unknown) => void;
}

/** A transport that reads through our own source, so that an expired link can be renewed. */
async function loadingTask(source: SheetSource, fail: (error: unknown) => void) {
  const first = await source.read(0, SHEET_CHUNK);
  const shared = {
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    // The same substitute fonts on every machine, not whatever is installed.
    useSystemFonts: false,
  };
  if (first.data.length >= first.total) return getDocument({ ...shared, data: first.data });

  const abort = new AbortController();
  const transport = new (class extends PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number): void {
      source.read(begin, end, abort.signal).then(
        (part) => {
          this.onDataRange(begin, part.data);
        },
        (error: unknown) => {
          if (!abort.signal.aborted) fail(error);
        },
      );
    }
    override abort(): void {
      abort.abort();
    }
  })(first.total, first.data);
  return getDocument({
    ...shared,
    range: transport,
    rangeChunkSize: SHEET_CHUNK,
    disableAutoFetch: true,
    disableStream: true,
  });
}

/** The one place that knows the PDF library, so that tests can stand in for it. */
export async function openSheet(url: string, hooks: SheetHooks): Promise<Sheet> {
  let failOpening: (error: unknown) => void = () => undefined;
  const failedWhileOpening = new Promise<never>((_, reject) => {
    failOpening = reject;
  });
  let isOpen = false;
  const source = createSheetSource(url, hooks.renewUrl);
  const task = await loadingTask(source, (error) => {
    if (isOpen) hooks.onFailure(error);
    else failOpening(error);
  });
  const document = await Promise.race([task.promise, failedWhileOpening]).catch(
    (error: unknown) => {
      void task.destroy();
      throw error;
    },
  );
  isOpen = true;
  return {
    pageCount: document.numPages,
    render(number, canvas, cssWidth) {
      let isCancelled = false;
      let stop = () => {
        isCancelled = true;
      };
      const done = document.getPage(number).then(async (page) => {
        if (isCancelled) return;
        const natural = page.getViewport({ scale: 1 });
        const wanted = (cssWidth / natural.width) * window.devicePixelRatio;
        const scale = Math.min(wanted, MAX_CANVAS_SIDE / Math.max(natural.width, natural.height));
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${String(Math.floor(cssWidth))}px`;
        const rendering = page.render({ canvas, viewport });
        stop = () => {
          rendering.cancel();
        };
        await rendering.promise;
      });
      return {
        done,
        cancel: () => {
          stop();
        },
      };
    },
    destroy: () => void task.destroy(),
  };
}
