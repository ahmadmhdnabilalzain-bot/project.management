/** Tells an answer that is still wanted from one that a newer question or an ending overtook. */
export function latest(): { begin: () => () => boolean; cancel: () => void } {
  let issued = 0;
  return {
    begin() {
      const mine = ++issued;
      return () => mine === issued;
    },
    cancel() {
      issued += 1;
    },
  };
}
