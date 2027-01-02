/**
 * A print copy takes a process of hundreds of megabytes, so one API process makes one at a time
 * and lets only a few wait. More are refused at once rather than queued without end.
 */
import { printBusy } from './drawing.errors.js';

export type PrintSlots = <T>(work: () => Promise<T>) => Promise<T>;

/** One line per process for everything that reads and draws a whole drawing. */
export const PRINT_SLOTS = Symbol('PRINT_SLOTS');

export function printSlots(mayWait: number): PrintSlots {
  let last: Promise<unknown> = Promise.resolve();
  let held = 0;
  return async (work) => {
    if (held > mayWait) throw printBusy();
    held += 1;
    const mine = last.then(work).finally(() => {
      held -= 1;
    });
    // A failure is its caller's alone: the next one starts all the same.
    last = mine.catch(() => undefined);
    return mine;
  };
}
