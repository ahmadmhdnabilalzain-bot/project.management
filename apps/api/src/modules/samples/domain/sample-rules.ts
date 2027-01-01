/** What a material sample needs before it can be sent (design material samples 2.5). Pure. */
import type { SampleKind } from '@pm/contracts';

export interface SampleReadiness {
  readonly sampleKind: SampleKind;
  readonly photosPriceFreeConfirmed: boolean;
  readonly appliesProjectWide: boolean;
  readonly usageLocationCount: number;
  readonly fileRoles: readonly string[];
}

/** A mock-up or a finish board has no datasheet of its own. */
const NEEDS_DATASHEET: Readonly<Record<SampleKind, boolean>> = {
  physical_sample: true,
  mock_up: false,
  finish_board: false,
};

/** The field names that are still missing, in a stable order. */
export function missingForSample(sample: SampleReadiness): string[] {
  return [
    ...(NEEDS_DATASHEET[sample.sampleKind] && !sample.fileRoles.includes('datasheet')
      ? ['files.datasheet']
      : []),
    ...(sample.photosPriceFreeConfirmed ? [] : ['photosPriceFreeConfirmed']),
    ...(sample.appliesProjectWide || sample.usageLocationCount > 0 ? [] : ['usageLocationNodeIds']),
  ];
}

/**
 * R-SMP-1: the sender answers for the material, or enters it for a company that cannot send
 * anything itself (a subcontractor or supplier on record, L-061). The chain of appointments is not
 * recorded yet, so which contractor such a company works under is not checked.
 */
export function mayAnswerFor(
  senderOrgId: string,
  responsible: { readonly organisationId: string; readonly recordOnly: boolean },
): boolean {
  return responsible.organisationId === senderOrgId || responsible.recordOnly;
}

/** What two samples must share for the newer one to take the older one's place. */
export interface SampleLine {
  readonly submittedByOrgId: string;
  readonly disciplineCode: string | null;
  readonly categoryCode: string;
}

/**
 * The approver of the replacement holds authority over its discipline, not over every other, and a
 * company replaces only what it sent itself.
 */
export function mayTakeThePlaceOf(replaced: SampleLine, replacement: SampleLine): boolean {
  return (
    replaced.submittedByOrgId === replacement.submittedByOrgId &&
    replaced.disciplineCode === replacement.disciplineCode &&
    replaced.categoryCode === replacement.categoryCode
  );
}
