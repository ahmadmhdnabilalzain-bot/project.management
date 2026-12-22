import type {
  Finding,
  FindingCode,
  Lookup,
  NoteCode,
  StepId,
  UnavailableStep,
  Withheld,
} from './verify-types.js';

/** Collects findings so one verification reports every failure, not just the first. */
export class Report {
  readonly findings: Finding[] = [];
  readonly notes: NoteCode[] = [];
  readonly skipped: StepId[] = [];
  readonly unavailable: UnavailableStep[] = [];

  integrity(code: FindingCode, detail: string): void {
    this.findings.push({ code, severity: 'integrity', detail });
  }

  informational(code: FindingCode, detail: string): void {
    this.findings.push({ code, severity: 'informational', detail });
  }

  /** One finding per reason, however many values it covers. */
  withheld({ reason }: Withheld): void {
    const code = reason === 'erased' ? 'PRIVATE_DETAILS_ERASED' : 'PRIVATE_DETAILS_NOT_SHOWN';
    if (this.findings.some((finding) => finding.code === code)) return;
    this.informational(
      code,
      reason === 'erased'
        ? 'the private details were erased and can no longer be checked'
        : 'the private details are readable by the signing company only',
    );
  }

  note(code: NoteCode): void {
    this.notes.push(code);
  }

  /**
   * Unwraps a lookup for a step. Returns the value, or undefined after recording
   * why the step could not run. Anything that is not a well-formed lookup is
   * `unavailable`, so a caller's mistake can never pass for a checked step.
   */
  resolve<T>(
    step: StepId,
    lookup: Lookup<T> | Withheld | undefined,
  ): { readonly value: T } | undefined {
    switch (lookup?.status) {
      case 'withheld':
        this.withheld(lookup);
        return undefined;
      case 'ok':
        if (lookup.value !== undefined) return { value: lookup.value };
        this.#unresolved(step, 'the lookup returned no value');
        return undefined;
      case 'skipped':
        this.skipped.push(step);
        return undefined;
      case 'unavailable':
        this.#unresolved(step, lookup.reason);
        return undefined;
      case undefined:
        this.#unresolved(step, 'no lookup was supplied');
        return undefined;
      default: {
        lookup satisfies never;
        this.#unresolved(step, 'the lookup status is not recognised');
        return undefined;
      }
    }
  }

  #unresolved(step: StepId, reason: string): void {
    this.unavailable.push({ step, reason });
  }

  get hasIntegrityFailure(): boolean {
    return this.findings.some((finding) => finding.severity === 'integrity');
  }
}
