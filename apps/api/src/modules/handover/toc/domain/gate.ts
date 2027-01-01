/**
 * What refuses a taking over (design section 5.4): the same populations the meter counts, checked
 * in a fixed order so that a refusal is reproducible. It passes exactly when the meter blocks
 * nothing.
 */
import type { TocGateCode } from '@pm/contracts';
import type { Attestation, MeterInputs } from '../../domain/meter.js';

const NAMED_ITEMS_MAX = 20;

interface Count {
  readonly met: number;
  readonly total: number;
}

export interface GateInputs {
  readonly authority: MeterInputs['authority'];
  readonly package: MeterInputs['package'];
  readonly quality:
    | { readonly kept: true; readonly holdPoints: Count; readonly criticalSnags: Count }
    | { readonly kept: false };
  readonly attested: ReadonlySet<Attestation>;
  /** The required items that are neither accepted nor waived. */
  readonly openItems: readonly { readonly ref: string; readonly status: string }[];
}

export interface GateRefusal {
  readonly code: TocGateCode;
  readonly params: Readonly<Record<string, unknown>>;
}

const refuse = (code: TocGateCode, params: GateRefusal['params'] = {}): GateRefusal => ({
  code,
  params,
});

function quality({ quality, attested }: GateInputs): GateRefusal | null {
  if (!quality.kept) {
    return attested.has('quality_records') ? null : refuse('QUALITY_RECORDS_UNATTESTED');
  }
  const { holdPoints, criticalSnags } = quality;
  if (holdPoints.met < holdPoints.total) {
    return refuse('HOLD_POINTS_UNRELEASED', { unreleasedCount: holdPoints.total - holdPoints.met });
  }
  if (criticalSnags.met < criticalSnags.total) {
    return refuse('CRITICAL_SNAGS_OPEN', { openCount: criticalSnags.total - criticalSnags.met });
  }
  return null;
}

function closeoutPackage({ package: items, attested, openItems }: GateInputs): GateRefusal | null {
  if (items.total === 0) {
    return attested.has('package_not_required') ? null : refuse('CLOSEOUT_CHECKLIST_EMPTY');
  }
  if (items.met >= items.total) return null;
  return refuse('CLOSEOUT_ITEMS_OPEN', {
    openCount: items.total - items.met,
    items: openItems.slice(0, NAMED_ITEMS_MAX).map(({ ref, status }) => ({ ref, status })),
  });
}

function authority({ authority: outputs, attested }: GateInputs): GateRefusal | null {
  const { met, total, verified } = outputs;
  if (met < total) return refuse('MANDATORY_APPROVAL_MISSING', { openCount: total - met });
  if ((verified && total > 0) || attested.has('authority_outputs')) return null;
  return refuse('AUTHORITY_OUTPUTS_UNVERIFIED');
}

export function firstRefusal(inputs: GateInputs): GateRefusal | null {
  return quality(inputs) ?? closeoutPackage(inputs) ?? authority(inputs);
}
