import { useEffect, useState } from 'react';
import { currentWait, type StepUpWait } from './step-up-address';

/**
 * The wait in force, and whether it has passed while on screen. One timer, nothing that ticks.
 * `minutes` is what the server asked for, `null` when it asked for no wait.
 */
export function useStepUpWait(storage: Storage, minutes: number | null, isRequired: boolean) {
  const key = `${String(minutes)}:${String(isRequired)}`;
  const read = (): { key: string; wait: StepUpWait | null } => ({
    key,
    wait: currentWait(storage, minutes, isRequired),
  });
  const [held, setHeld] = useState(read);
  // Read during the render, so that "Continue" never shows for a moment inside a wait.
  if (held.key !== key) setHeld(read());
  const endsAt = held.wait?.endsAt ?? null;
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (endsAt === null) return undefined;
    const timer = window.setTimeout(() => {
      setPassed(endsAt);
    }, endsAt - Date.now());
    return () => {
      window.clearTimeout(timer);
    };
  }, [endsAt]);
  const isOver = endsAt !== null && passed === endsAt;
  return { isWaiting: endsAt !== null && !isOver, isOver, minutes: held.wait?.minutes ?? 1 };
}
