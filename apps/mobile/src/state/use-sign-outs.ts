import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { SignOuts } from '../core/sign-outs';
import { warn } from '../platform/log';
import { secrets } from '../platform/store';

const RETRY_MS = 30_000;

/**
 * Ends left sign-ins at their server: at start, and while any waits, every half minute and when the
 * app comes to the front. `unended` is how many the server has not confirmed.
 */
export function useSignOuts(fetch: ConstructorParameters<typeof SignOuts>[0]['fetch']) {
  const [unended, setUnended] = useState(0);
  const [signOuts] = useState(() => {
    const added = () => {
      // At least one waits, whatever the keystore answers next.
      setUnended((count) => Math.max(count, 1));
    };
    return new SignOuts({ secrets, fetch, now: Date.now, report: warn, added });
  });

  const endLeft = useCallback(async () => {
    try {
      setUnended(await signOuts.flush());
    } catch (error) {
      warn('The left sign-ins could not be read', error);
    }
  }, [signOuts]);

  // Once at start. State is set in the callback, when the answer is there.
  useEffect(() => {
    signOuts.flush().then(setUnended, (error: unknown) => {
      warn('The left sign-ins could not be read', error);
    });
  }, [signOuts]);
  useEffect(() => {
    if (unended === 0) return undefined;
    const timer = setInterval(() => void endLeft(), RETRY_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void endLeft();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [unended, endLeft]);

  return { signOuts, unended, endLeft };
}
