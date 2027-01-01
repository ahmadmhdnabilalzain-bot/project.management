/** Runs each piece of work after the one before, so the last thing typed is the last thing kept. */
export function oneAfterAnother() {
  let last: Promise<unknown> = Promise.resolve();
  return (work: () => Promise<unknown>): Promise<unknown> => {
    last = last.catch(() => undefined).then(work);
    return last;
  };
}
