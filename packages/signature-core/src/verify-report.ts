import type {
  Finding,
  FindingCode,
  Lookup,
  NoteCode,
  StepId,
  UnavailableStep,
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

  note(code: NoteCode): void {
    this.notes.push(code);
  }

  /**
   * Unwraps a lookup for a step. Returns the value, or undefined after recording
   * why the step could not run (skipped or unavailable).
   */
  resolve<T>(step: StepId, lookup: Lookup<T>): { readonly value: T } | undefined {
    if (lookup.status === 'ok') return { value: lookup.value };
    if (lookup.status === 'skipped') {
      this.skipped.push(step);
    } else {
      this.unavailable.push({ step, reason: lookup.reason });
    }
    return undefined;
  }

  get hasIntegrityFailure(): boolean {
    return this.findings.some((finding) => finding.severity === 'integrity');
  }
}
