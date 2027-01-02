import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { LockState, ScreenLock } from '../core/screen-lock';

const NOTHING_TO_HEAR = () => () => undefined;
const CHECKING = (): LockState => 'checking';

/** Tells the lock when the app leaves and returns, and says what it is now. */
export function useScreenLock(lock: ScreenLock | undefined): LockState {
  const state = useSyncExternalStore(lock?.subscribe ?? NOTHING_TO_HEAR, lock?.current ?? CHECKING);

  useEffect(() => {
    if (lock === undefined) return undefined;
    void lock.comeBack();
    // `inactive` is not leaving: a phone reports it for its own dialogs and panels.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') void lock.leave();
      if (next === 'active') void lock.comeBack();
    });
    return () => {
      subscription.remove();
    };
  }, [lock]);

  return state;
}
