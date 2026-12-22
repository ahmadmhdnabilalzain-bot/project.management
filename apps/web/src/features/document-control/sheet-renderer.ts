import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** A canvas larger than this on either side costs more memory than a phone or laptop should give. */
const MAX_CANVAS_SIDE = 4096;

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

/** The one place that knows the PDF library, so that tests can stand in for it. */
export async function openSheet(url: string): Promise<Sheet> {
  const task = getDocument({ url });
  const document = await task.promise;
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
