import { logger } from '../../observability/logger';
import {
  isColourFallback,
  problemOf,
  reportedWarning,
  WARNING_PREFIX,
  warningKind,
  type SheetProblem,
} from './sheet-dropped';

/**
 * Listens to everything the library warns about while one file is open: its worker's messages, and
 * the part of the library that draws on the page's own thread. Returns how to stop.
 */
export function watchWarnings(
  port: Worker,
  onProblem: (problem: SheetProblem) => void,
): () => void {
  const logged = new Set<string>();
  // Once for each kind in a file, and never the file's content.
  const log = (message: string, warning: string) => {
    const kind = warningKind(warning);
    if (logged.has(kind)) return;
    logged.add(kind);
    logger.warn(message, { kind });
  };
  const heed = (warning: string) => {
    if (isColourFallback(warning)) log('The sheet’s colours are approximate.', warning);
    const problem = problemOf(warning);
    if (!problem) return;
    log('The sheet may be incomplete.', warning);
    onProblem(problem);
  };
  const onMessage = (event: MessageEvent) => {
    const warning = reportedWarning(event.data);
    if (warning !== undefined) heed(warning);
  };
  port.addEventListener('message', onMessage);

  /* eslint-disable no-console -- the console is the only place the library reports this */
  const before = console.warn;
  const during = (...args: unknown[]) => {
    before(...args);
    const [first] = args;
    if (typeof first === 'string' && first.startsWith(WARNING_PREFIX)) heed(first);
  };
  console.warn = during;
  return () => {
    port.removeEventListener('message', onMessage);
    // Only if nothing has wrapped it since: otherwise its chain would be cut.
    if (console.warn === during) console.warn = before;
  };
  /* eslint-enable no-console */
}
