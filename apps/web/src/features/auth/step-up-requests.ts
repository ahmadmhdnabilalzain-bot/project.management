import type { ApiError } from '../../api/errors';

/** The levels `GET /auth/step-up` knows, the weaker first. */
export type StepUpLevel = 'pm-password' | 'pm-mfa';

/**
 * The one place that hears an action needs a fresh sign-in. The API client writes to it, outside
 * React; the prompt reads it.
 */
export interface StepUpRequests {
  /**
   * Asks for the prompt. Settles when it is put off: until then the refused call is held, so that
   * no screen shows a failure of its own beside the prompt.
   */
  readonly request: (error: ApiError) => Promise<void>;
  readonly dismiss: () => void;
  /** The level asked for while a prompt is due, otherwise `null`. */
  readonly current: () => StepUpLevel | null;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createStepUpRequests(): StepUpRequests {
  let asked: StepUpLevel | null = null;
  let held: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const set = (next: StepUpLevel | null) => {
    asked = next;
    for (const listener of listeners) listener();
  };
  return {
    request: (error) => {
      const wanted = error.problem?.params?.['acr'] === 'pm-mfa' ? 'pm-mfa' : 'pm-password';
      // Several refusals make one prompt, at the strongest level any of them asked for.
      set(asked === 'pm-mfa' ? asked : wanted);
      return new Promise<void>((resolve) => held.push(resolve));
    },
    dismiss: () => {
      set(null);
      for (const release of held) release();
      held = [];
    },
    current: () => asked,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
