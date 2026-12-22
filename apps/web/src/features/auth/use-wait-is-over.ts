import { useEffect, useState } from 'react';
import { waitEndsAt } from './step-up-address';

/** Whether a wait of `minutes` has passed; `null` is no wait. One timer, nothing that ticks. */
export function useWaitIsOver(storage: Storage, minutes: number | null): boolean {
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    if (minutes === null) return undefined;
    const now = Date.now();
    const timer = window.setTimeout(
      () => {
        setIsOver(true);
      },
      waitEndsAt(storage, minutes, now) - now,
    );
    return () => {
      window.clearTimeout(timer);
      setIsOver(false);
    };
  }, [storage, minutes]);
  return isOver;
}
