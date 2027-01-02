'use dom';

import type { DOMProps } from 'expo/dom';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { useEffect, useRef, useState } from 'react';

/**
 * A drawing on screen, drawn by pdf.js from bytes on the phone, so it needs no signal. A web page
 * inside the app on a phone, the page itself in a browser.
 */
export default function Sheet({
  base64,
  contentType,
}: {
  readonly base64: string;
  readonly contentType: string;
  readonly dom?: DOMProps;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const isPdf = contentType === 'application/pdf';

  useEffect(() => {
    if (!isPdf || canvas.current === null) return undefined;
    const target = canvas.current;
    // pdf.js runs on the page's own thread: there is no worker file to load without a signal.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    const task = getDocument({
      data: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)),
    });
    void task.promise
      .then(async (document) => {
        const page = await document.getPage(1);
        const viewport = page.getViewport({ scale: 2 });
        target.width = viewport.width;
        target.height = viewport.height;
        await page.render({ canvas: target, viewport }).promise;
        target.dataset['drawn'] = 'true';
      })
      .catch(() => {
        setFailed(true);
      });
    return () => {
      void task.destroy();
    };
  }, [base64, isPdf]);

  if (!isPdf) {
    return <img alt="" src={`data:${contentType};base64,${base64}`} style={{ width: '100%' }} />;
  }
  if (failed) return <p role="alert">⚠</p>;
  return <canvas ref={canvas} style={{ width: '100%', background: '#ffffff' }} />;
}
