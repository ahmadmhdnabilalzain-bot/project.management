import type { ApiError } from '../../api/errors';

/** The levels `GET /auth/step-up` knows. */
export type StepUpLevel = 'pm-password' | 'pm-mfa';

/**
 * The one place that hears an action needs a fresh sign-in. The API client writes to it, outside
 * React; the prompt reads it.
 */
export interface StepUpRequests {
  readonly request: (error: ApiError) => void;
  readonly dismiss: () => void;
  /** The level asked for while a prompt is due, otherwise `null`. */
  readonly current: () => StepUpLevel | null;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createStepUpRequests(): StepUpRequests {
  let asked: StepUpLevel | null = null;
  const listeners = new Set<() => void>();
  const set = (next: StepUpLevel | null) => {
    asked = next;
    for (const listener of listeners) listener();
  };
  return {
    request: (error) => {
      set(error.problem?.params?.['acr'] === 'pm-mfa' ? 'pm-mfa' : 'pm-password');
    },
    dismiss: () => {
      set(null);
    },
    current: () => asked,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
