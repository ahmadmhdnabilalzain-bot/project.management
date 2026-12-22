/**
 * The PDF library's worker, plus one thing: it passes each of the library's warnings to the page.
 * They go to this worker's console and nowhere else. Nothing but the library runs here, so every
 * warning is one of its own, its decoders included.
 *
 * The readable build, which the bundler minifies: the one `vite-plugins/pdfjs-size-limits.ts` can read.
 */
import 'pdfjs-dist/build/pdf.worker.mjs';
import { LIBRARY_WARNING } from './sheet-dropped';

/* eslint-disable no-console -- the console is the only place the library reports this */
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  postMessage({ type: LIBRARY_WARNING, warning: String(args[0]) });
  warn(...args);
};
