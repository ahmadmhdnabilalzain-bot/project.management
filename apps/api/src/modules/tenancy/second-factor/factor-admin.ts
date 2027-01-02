/** What the worker may do at the identity provider about a lost second factor: forget it. */
export interface FactorAdmin {
  /** The issuer whose subjects this directory knows. */
  readonly issuer: string;
  /**
   * Takes away every second factor of the subject and ends their sessions. Safe to run again.
   * Throws an `EffectFailure` that says whether trying again can help.
   */
  resetSecondFactor(subject: string, signal: AbortSignal): Promise<void>;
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
