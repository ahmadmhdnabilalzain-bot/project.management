import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  ParentBasedSampler,
  type Sampler,
  SamplingDecision,
  type SamplingResult,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace';

/**
 * Ratio sampler that draws its own random number instead of hashing the trace id. The trace id of
 * a remote parent is chosen by the caller, so a deterministic trace-id ratio would let a client
 * pick ids that always fall under the threshold and force 100% sampling (OB-4).
 */
class LocalRandomRatioSampler implements Sampler {
  constructor(private readonly ratio: number) {}

  shouldSample(): SamplingResult {
    return {
      decision:
        Math.random() < this.ratio
          ? SamplingDecision.RECORD_AND_SAMPLED
          : SamplingDecision.NOT_RECORD,
    };
  }

  toString(): string {
    return `LocalRandomRatioSampler{${String(this.ratio)}}`;
  }
}

/**
 * Head sampler (ADR-0018 O4). Root spans use the ratio. A remote parent flagged sampled is NOT
 * trusted: it is decided again by the same ratio, using local randomness (not the caller's trace id), so an outside client cannot force 100% sampling
 * with a `traceparent` header (OB-4). A remote parent that is not sampled is dropped. A local
 * parent decides for its children, so a trace is never half recorded.
 */
export function buildSampler(ratio: number): Sampler {
  const ratioSampler = new TraceIdRatioBasedSampler(ratio);
  return new ParentBasedSampler({
    root: ratioSampler,
    remoteParentSampled: new LocalRandomRatioSampler(ratio),
    remoteParentNotSampled: new AlwaysOffSampler(),
    localParentSampled: new AlwaysOnSampler(),
    localParentNotSampled: new AlwaysOffSampler(),
  });
}
