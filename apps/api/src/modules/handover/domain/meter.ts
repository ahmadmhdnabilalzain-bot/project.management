/**
 * The readiness meter (design section 3): pure, and in exact integer arithmetic. A scope that is
 * empty or cannot be verified gets a unit that only a person's attestation meets, so that nothing
 * reads as complete because nothing was recorded.
 */

export type MeterComponent = 'authority' | 'package' | 'quality';
export const METER_COMPONENTS: readonly MeterComponent[] = ['authority', 'package', 'quality'];

export type Attestation = 'authority_outputs' | 'package_not_required' | 'quality_records';

export type MeterWarning =
  | 'authority_outputs_unverified'
  | 'authority_outputs_attested'
  | 'package_empty'
  | 'package_not_required_declared'
  | 'package_all_waived'
  | 'quality_records_unkept'
  | 'quality_records_attested'
  | 'quality_not_started';

/** Weights in basis points. They add up to 10000, and any of them may be 0. */
export type Weights = Readonly<Record<MeterComponent, number>>;

interface Count {
  readonly met: number;
  readonly total: number;
}

export interface MeterInputs {
  /** The counted requirements of the hand-over gate; `verified` when every rule is. */
  readonly authority: Count & { readonly verified: boolean };
  /** The required items that apply. */
  readonly package: Count & { readonly waived: number };
  /** Hold points and critical snags, or `kept: false` while the product records neither. */
  readonly quality: ({ readonly kept: true } & Count) | { readonly kept: false };
  /** The attestations that stand. */
  readonly attested: ReadonlySet<Attestation>;
}

export interface ComponentReading extends Count {
  readonly applicable: boolean;
}

export interface Meter {
  readonly readinessBp: number;
  readonly blockingCount: number;
  readonly waivedUnits: number;
  readonly state: 'not_started' | 'in_progress' | 'ready';
  readonly components: Readonly<Record<MeterComponent, ComponentReading>>;
  readonly warnings: readonly MeterWarning[];
}

/** The attestation each synthetic unit waits for, by component. */
export const ATTESTATION_OF: Readonly<Record<MeterComponent, Attestation>> = {
  authority: 'authority_outputs',
  package: 'package_not_required',
  quality: 'quality_records',
};

const FULL_BP = 10_000;

interface Judged {
  readonly count: Count;
  readonly warnings: readonly MeterWarning[];
}

function authorityUnits({ authority, attested }: MeterInputs): Judged {
  const { met, total, verified } = authority;
  if (verified && total > 0) return { count: { met, total }, warnings: [] };
  const stands = attested.has('authority_outputs');
  return {
    count: { met: met + (stands ? 1 : 0), total: total + 1 },
    warnings: [stands ? 'authority_outputs_attested' : 'authority_outputs_unverified'],
  };
}

function packageUnits({ package: items, attested }: MeterInputs): Judged {
  const { met, total, waived } = items;
  if (total > 0) {
    return { count: { met, total }, warnings: waived === total ? ['package_all_waived'] : [] };
  }
  const stands = attested.has('package_not_required');
  return {
    count: { met: stands ? 1 : 0, total: 1 },
    warnings: [stands ? 'package_not_required_declared' : 'package_empty'],
  };
}

function qualityUnits({ quality, attested }: MeterInputs): Judged {
  if (!quality.kept) {
    const stands = attested.has('quality_records');
    return {
      count: { met: stands ? 1 : 0, total: 1 },
      warnings: [stands ? 'quality_records_attested' : 'quality_records_unkept'],
    };
  }
  const { met, total } = quality;
  return { count: { met, total }, warnings: total === 0 ? ['quality_not_started'] : [] };
}

/** `floor(10000 * sum(weight * met / total) / sum(weight))`, as one fraction. */
function weighted(readings: Meter['components'], weights: Weights): number {
  let numerator = 0n;
  let denominator = 1n;
  let weightSum = 0n;
  for (const component of METER_COMPONENTS) {
    const { applicable, met, total } = readings[component];
    if (!applicable) continue;
    const weight = BigInt(weights[component]);
    numerator = numerator * BigInt(total) + weight * BigInt(met) * denominator;
    denominator *= BigInt(total);
    weightSum += weight;
  }
  if (weightSum === 0n) return 0;
  return Number((BigInt(FULL_BP) * numerator) / (denominator * weightSum));
}

export function measure(inputs: MeterInputs, weights: Weights): Meter {
  const judged = {
    authority: authorityUnits(inputs),
    package: packageUnits(inputs),
    quality: qualityUnits(inputs),
  };
  const reading = ({ count }: Judged): ComponentReading => ({
    applicable: count.total > 0,
    ...count,
  });
  const components = {
    authority: reading(judged.authority),
    package: reading(judged.package),
    quality: reading(judged.quality),
  };
  const all = METER_COMPONENTS.map((component) => components[component]);
  const blockingCount = all.reduce((sum, { met, total }) => sum + total - met, 0);
  const anyMet = all.some(({ met }) => met > 0);
  return {
    // A component that weighs nothing still blocks: only an empty blocking list reads 100%.
    readinessBp:
      blockingCount === 0 ? FULL_BP : Math.min(weighted(components, weights), FULL_BP - 1),
    blockingCount,
    waivedUnits: inputs.package.waived,
    state: blockingCount === 0 ? 'ready' : anyMet ? 'in_progress' : 'not_started',
    components,
    warnings: METER_COMPONENTS.flatMap((component) => judged[component].warnings),
  };
}
