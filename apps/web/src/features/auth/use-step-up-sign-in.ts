import { sessionRoute } from '@pm/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { ApiError, API_CLIENT_ERROR } from '../../api/errors';
import { describeError, logger } from '../../observability/logger';
import { loginUrl, stepUpUrl, useAuthPlatform } from './platform';
import { rememberLevel } from './step-up-address';
import type { StepUpLevel } from './step-up-requests';

export type StepUpProblem = 'offline' | 'unavailable';

/**
 * `asking`: the session is being checked, and closing still cancels. `leaving`: the browser has been
 * sent away, which nothing can call back. `stuck`: it was sent and the page is still here.
 */
export type StepUpPhase = 'idle' | 'asking' | 'leaving' | 'stuck';

/** How long a page may take to be replaced before the person is offered a way out. */
const STUCK_AFTER_MS = 15_000;

/**
 * Leaves for a fresh sign-in. The step-up address is a whole page, so the session is asked for
 * first: a server that cannot answer is told about here, not as raw text on a blank page.
 *
 * `cancel` outdates the attempt under way: whatever it hears afterwards, it does nothing. So does
 * coming back to a page the browser kept, which starts afresh.
 */
export function useStepUpSignIn() {
  const client = useApiClient();
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const [phase, setPhase] = useState<StepUpPhase>('idle');
  const [problem, setProblem] = useState<StepUpProblem | null>(null);

  const latest = useRef(0);
  const stuckTimer = useRef<number>(undefined);

  const cancel = useCallback(() => {
    latest.current += 1;
    window.clearTimeout(stuckTimer.current);
    setProblem(null);
    setPhase('idle');
  }, []);
  // A prompt that is gone altogether leaves nothing behind it either.
  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    const startAfresh = (event: PageTransitionEvent) => {
      if (event.persisted) cancel();
    };
    window.addEventListener('pageshow', startAfresh);
    return () => {
      window.removeEventListener('pageshow', startAfresh);
    };
  }, [cancel]);

  const leave = (url: string) => {
    setPhase('leaving');
    stuckTimer.current = window.setTimeout(() => {
      setPhase('stuck');
    }, STUCK_AFTER_MS);
    assign(url);
  };

  const signIn = async (level: StepUpLevel, returnTo: string) => {
    latest.current += 1;
    const attempt = latest.current;
    const isStale = () => attempt !== latest.current;
    window.clearTimeout(stuckTimer.current);
    setPhase('asking');
    setProblem(null);
    try {
      const { data } = await client.call(sessionRoute);
      if (isStale()) return;
      const isSignedIn = 'authenticated' in data && data.authenticated;
      if (isSignedIn) rememberLevel(storage, level);
      leave(isSignedIn ? stepUpUrl(apiBasePath, level, returnTo) : loginUrl(apiBasePath, returnTo));
    } catch (error) {
      if (isStale()) return;
      if (error instanceof ApiError && error.status === 401) {
        leave(loginUrl(apiBasePath, returnTo));
        return;
      }
      logger.warn('Could not start a fresh sign-in.', describeError(error));
      const isOffline =
        error instanceof ApiError &&
        (error.code === API_CLIENT_ERROR.network || error.code === API_CLIENT_ERROR.timeout);
      setProblem(isOffline ? 'offline' : 'unavailable');
      setPhase('idle');
    }
  };

  return { signIn, cancel, phase, problem };
}
