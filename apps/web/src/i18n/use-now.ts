import { useEffect, useState } from 'react';

const MINUTE_MS = 60_000;

/** The time, moved on each minute, so that "3 minutes ago" stays true on a page left open. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, MINUTE_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}
