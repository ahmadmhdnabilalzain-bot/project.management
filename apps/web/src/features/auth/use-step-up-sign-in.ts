import { sessionRoute } from '@pm/contracts';
import { useState } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { ApiError, API_CLIENT_ERROR } from '../../api/errors';
import { describeError, logger } from '../../observability/logger';
import { loginUrl, stepUpUrl, useAuthPlatform } from './platform';
import { rememberLevel } from './step-up-address';
import type { StepUpLevel } from './step-up-requests';

export type StepUpProblem = 'offline' | 'unavailable';

/**
 * Leaves for a fresh sign-in. The step-up address is a whole page, so the session is asked for
 * first: a server that cannot answer is told about here, not as raw text on a blank page.
 */
export function useStepUpSignIn() {
  const client = useApiClient();
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const [isLeaving, setIsLeaving] = useState(false);
  const [problem, setProblem] = useState<StepUpProblem | null>(null);

  const signIn = async (level: StepUpLevel, returnTo: string) => {
    setIsLeaving(true);
    setProblem(null);
    try {
      const { data } = await client.call(sessionRoute);
      const isSignedIn = 'authenticated' in data && data.authenticated;
      if (isSignedIn) rememberLevel(storage, level);
      assign(
        isSignedIn ? stepUpUrl(apiBasePath, level, returnTo) : loginUrl(apiBasePath, returnTo),
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        assign(loginUrl(apiBasePath, returnTo));
        return;
      }
      logger.warn('Could not start a fresh sign-in.', describeError(error));
      const isOffline =
        error instanceof ApiError &&
        (error.code === API_CLIENT_ERROR.network || error.code === API_CLIENT_ERROR.timeout);
      setProblem(isOffline ? 'offline' : 'unavailable');
      setIsLeaving(false);
    }
  };

  return {
    signIn,
    isLeaving,
    problem,
    reset: () => {
      setProblem(null);
      setIsLeaving(false);
    },
  };
}
