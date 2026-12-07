import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  ParentBasedSampler,
  type Sampler,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace';

/**
 * Head sampler (ADR-0018 O4). Root spans use the ratio. A remote parent flagged sampled is NOT
 * trusted: it is decided again by the same ratio, so an outside client cannot force 100% sampling
 * with a `traceparent` header (OB-4). A remote parent that is not sampled is dropped. A local
 * parent decides for its children, so a trace is never half recorded.
 */
export function buildSampler(ratio: number): Sampler {
  const ratioSampler = new TraceIdRatioBasedSampler(ratio);
  return new ParentBasedSampler({
    root: ratioSampler,
    remoteParentSampled: ratioSampler,
    remoteParentNotSampled: new AlwaysOffSampler(),
    localParentSampled: new AlwaysOnSampler(),
    localParentNotSampled: new AlwaysOffSampler(),
  });
}
