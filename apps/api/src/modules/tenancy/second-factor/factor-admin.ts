/** What the worker may do at the identity provider about a lost second factor: forget it. */
export interface FactorAdmin {
  /** The issuer whose subjects this directory knows. */
  readonly issuer: string;
  /**
   * Takes away second factors of the subject and ends their sessions. Safe to run again.
   * Asks `chooseRemoval`, with the factors found now, which ones to remove, and removes only those.
   * The caller keeps the first answer durably and gives it again, so that a later run never takes
   * away a factor enrolled since, and knows that a factor may be gone whatever happens to the
   * answer or to the process.
   * Throws an `EffectFailure` that says whether trying again can help.
   */
  resetSecondFactor(
    subject: string,
    signal: AbortSignal,
    chooseRemoval: (found: readonly string[]) => Promise<readonly string[]>,
  ): Promise<void>;
}

/** Bound by the worker when it is set up for resets; unbound, a reset fails and says so. */
export interface DeferredFactorAdmin {
  bind(admin: FactorAdmin): void;
  current(): FactorAdmin | null;
}

export function deferredFactorAdmin(): DeferredFactorAdmin {
  let bound: FactorAdmin | null = null;
  return {
    bind: (admin) => {
      bound = admin;
    },
    current: () => bound,
  };
}
