/** Runs one thing at a time, in the order asked. */
export type Turns = <T>(run: () => Promise<T>) => Promise<T>;

export function createTurns(): Turns {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const mine = last.then(run);
    // A failure is its caller's alone: the next run starts all the same.
    last = mine.catch(() => undefined);
    return mine;
  };
}
