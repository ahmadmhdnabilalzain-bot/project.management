import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  trace,
  TraceFlags,
} from '@opentelemetry/api';
import { SamplingDecision } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { buildResource } from './resource.js';
import { buildSampler } from './sampler.js';
import { assertTelemetryRegistered, SDK_NOT_REGISTERED_MESSAGE } from './self-check.js';
import { shutdownTelemetry, startTelemetry } from './start-telemetry.js';

const environment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
} as const;
const off = loadConfig(environment);
const on = loadConfig({ ...environment, TELEMETRY_MODE: 'console' });

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const SPAN_ID = 'b7ad6b7169203331';

function remoteParent(flags: TraceFlags) {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: TRACE_ID,
    spanId: SPAN_ID,
    traceFlags: flags,
    isRemote: true,
  });
}

function decide(ratio: number, parent: typeof ROOT_CONTEXT) {
  return buildSampler(ratio).shouldSample(parent, TRACE_ID, 'span', SpanKind.SERVER, {}, []);
}

afterEach(async () => {
  await shutdownTelemetry();
  trace.disable();
  context.disable();
  propagation.disable();
  vi.restoreAllMocks();
});

describe('head sampler (ADR-0018 O4)', () => {
  it('samples roots by ratio', () => {
    expect(decide(1, ROOT_CONTEXT).decision).toBe(SamplingDecision.RECORD_AND_SAMPLED);
    expect(decide(0, ROOT_CONTEXT).decision).toBe(SamplingDecision.NOT_RECORD);
  });

  it('does not trust a remote parent flagged sampled: the ratio decides again', () => {
    expect(decide(0, remoteParent(TraceFlags.SAMPLED)).decision).toBe(SamplingDecision.NOT_RECORD);
    expect(decide(1, remoteParent(TraceFlags.SAMPLED)).decision).toBe(
      SamplingDecision.RECORD_AND_SAMPLED,
    );
  });

  it('ignores a caller-chosen trace id: an all-zero id does not force sampling', () => {
    const forged = '00000000000000000000000000000001';
    const sampler = buildSampler(0.1);
    const parent = remoteParent(TraceFlags.SAMPLED);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(sampler.shouldSample(parent, forged, 's', SpanKind.SERVER, {}, []).decision).toBe(
      SamplingDecision.NOT_RECORD,
    );
    vi.spyOn(Math, 'random').mockReturnValue(0.05);
    expect(sampler.shouldSample(parent, forged, 's', SpanKind.SERVER, {}, []).decision).toBe(
      SamplingDecision.RECORD_AND_SAMPLED,
    );
  });

  it('drops a remote parent that is not sampled, even at ratio 1', () => {
    expect(decide(1, remoteParent(TraceFlags.NONE)).decision).toBe(SamplingDecision.NOT_RECORD);
  });
});

describe('resource', () => {
  it('names the service from the role and carries client, version, commit, instance and profile', () => {
    const resource = buildResource(off, 'instance-1');
    expect(resource.attributes).toMatchObject({
      'service.name': 'api',
      'service.version': off.version,
      'vcs.ref.head.revision': off.commit,
      'pm.client': off.client,
      'service.instance.id': 'instance-1',
      'deployment.environment.name': 'local',
    });
  });
});

describe('startTelemetry', () => {
  it('is a no-op when off: the global provider stays the no-op one', () => {
    startTelemetry(off);
    expect(() => {
      assertTelemetryRegistered(off);
    }).not.toThrow();
    expect(trace.getTracer('t').startSpan('s').isRecording()).toBe(false);
  });

  it('registers a real provider when on, honouring the sampler', () => {
    startTelemetry(on);
    const span = trace.getTracer('t').startSpan('s');
    expect(span.isRecording()).toBe(true);
    span.end();
    expect(() => {
      assertTelemetryRegistered(on);
    }).not.toThrow();
  });

  it('does not let OTEL_* environment variables change behaviour', () => {
    vi.stubEnv('OTEL_TRACES_SAMPLER', 'always_off');
    vi.stubEnv('OTEL_SERVICE_NAME', 'evil');
    startTelemetry(on);
    expect(trace.getTracer('t').startSpan('s').isRecording()).toBe(true);
    expect(buildResource(on).attributes['service.name']).toBe('api');
    vi.unstubAllEnvs();
  });

  it('propagates W3C Trace Context only: baggage is neither read nor written (T5)', () => {
    startTelemetry(on);
    expect(propagation.fields().sort()).toEqual(['traceparent', 'tracestate']);
    const extracted = propagation.extract(ROOT_CONTEXT, {
      baggage: 'userId=CANARY,tenant=CANARY',
      traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
    });
    expect(propagation.getBaggage(extracted)).toBeUndefined();
    const carrier: Record<string, string> = {};
    propagation.inject(extracted, carrier);
    expect(Object.keys(carrier)).not.toContain('baggage');
  });

  it('flushes and shuts down once, and again safely', async () => {
    startTelemetry(on);
    await expect(shutdownTelemetry()).resolves.toBeUndefined();
    await expect(shutdownTelemetry()).resolves.toBeUndefined();
  });
});

describe('startup self-check (ADR-0018 O2)', () => {
  it('refuses to start when telemetry is on but no SDK was registered', () => {
    expect(() => {
      assertTelemetryRegistered(on);
    }).toThrow(SDK_NOT_REGISTERED_MESSAGE);
  });

  it('passes when telemetry is off', () => {
    expect(() => {
      assertTelemetryRegistered(off);
    }).not.toThrow();
  });
});
