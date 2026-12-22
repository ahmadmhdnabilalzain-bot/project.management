/**
 * The PDF library's worker, plus one thing: it reports each picture the library leaves out.
 * The library's warnings go to this worker's console and nowhere else.
 */
import 'pdfjs-dist/build/pdf.worker.min.mjs';
import { isPictureLeftOut, PICTURE_LEFT_OUT } from './sheet-dropped';

/* eslint-disable no-console -- the console is the only place the library reports this */
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  if (isPictureLeftOut(args[0])) postMessage({ type: PICTURE_LEFT_OUT });
  warn(...args);
};
