import type { OverlayCompositor, SheetTextReader } from './sandbox.js';

/**
 * The compositor, running one file at a time however many jobs ask: each run starts processes
 * that may take hundreds of megabytes. A caller that gave up while it waited starts nothing.
 */
export function oneAtATime(compositor: OverlayCompositor): OverlayCompositor {
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const mine = last.then(run);
    // A failure is its caller's alone: the next run starts all the same.
    last = mine.catch(() => undefined);
    return mine;
  };
  return {
    canonicalize: (source, signal) => inTurn(() => compositor.canonicalize(source, signal)),
    pageFrames: (canonical, signal) => inTurn(() => compositor.pageFrames(canonical, signal)),
    compose: (job, signal) => inTurn(() => compositor.compose(job, signal)),
  };
}

/** The same for the reading of text: each run is a process of its own. */
export function readingOneAtATime(reader: SheetTextReader): SheetTextReader {
  let last: Promise<unknown> = Promise.resolve();
  return {
    sheetWords: (source, maxPages, signal) => {
      const mine = last.then(() => reader.sheetWords(source, maxPages, signal));
      last = mine.catch(() => undefined);
      return mine;
    },
  };
}
