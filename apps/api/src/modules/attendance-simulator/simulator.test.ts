import { describe, expect, it } from 'vitest';
import type { IngestRequest } from './device-client.js';
import { LOOP_MS, loopNumberAt, planLoop } from './scenario.js';
import { runForever, runLoop, type SimulatorDependencies } from './simulator.js';

const KEY = { tenantId: 't', projectId: 'p', deviceId: 'd', secret: new Uint8Array(32) };
const ACCEPTED = { receivedAt: '2026-01-01T00:00:00.000Z', results: [] };
const STOP = new Error('the test has seen enough');

/** A clock that only `sleep` and the test move. */
function gates(answer: (request: IngestRequest, call: number) => { status: number; body: string }) {
  let now = loopNumberAt(new Date('2026-01-01T00:00:00Z')) * LOOP_MS;
  const sent: IngestRequest[] = [];
  const failures: object[] = [];
  const deps: SimulatorDependencies = {
    provisioned: { keys: { turnstile: KEY, kiosk: KEY }, workerRefs: [] },
    clock: { now: () => new Date(now) },
    sleep: (ms) => {
      now += ms;
      return Promise.resolve();
    },
    logger: { info: () => undefined, error: (context) => failures.push(context) },
    transport: (request) => {
      sent.push(request);
      return Promise.resolve(answer(request, sent.length));
    },
  };
  return { deps, sent, failures, advance: (ms: number) => (now += ms) };
}

const ok = { status: 200, body: JSON.stringify(ACCEPTED) };

describe('a gate the API refuses', () => {
  it('sends a revoked device’s batch to the quarantine route', async () => {
    const revoked = { status: 403, body: JSON.stringify({ code: 'DEVICE_REVOKED' }) };
    const run = gates((request) => (request.path.includes('quarantine') ? ok : revoked));

    await expect(runLoop(run.deps, 0)).resolves.toBe(0);

    const paths = run.sent.map((request) => request.path);
    expect(paths.slice(0, 2)).toEqual([
      '/api/v1/attendance-ingest',
      '/api/v1/attendance-quarantine-ingest',
    ]);
    expect(run.sent).toHaveLength(2 * planLoop(0).length);
    expect(run.failures).toEqual([]);
  });

  it.each([
    ['another refusal', () => ({ status: 403, body: JSON.stringify({ code: 'FORBIDDEN' }) })],
    ['a body that is not JSON', () => ({ status: 502, body: '<html>' })],
    [
      'no connection',
      () => {
        throw new Error('ECONNREFUSED');
      },
    ],
  ])('logs %s, counts it and goes on with the next batch', async (_case, refusal) => {
    const run = gates((_request, call) => (call === 1 ? refusal() : ok));

    await expect(runLoop(run.deps, 0)).resolves.toBe(1);

    expect(run.sent).toHaveLength(planLoop(0).length);
    expect(run.failures).toHaveLength(1);
  });
});

describe('after a long pause', () => {
  it('goes on with the loop of the moment and leaves out the missed ones', async () => {
    const batches = planLoop(0).length;
    const run = gates((_request, call) => {
      if (call === batches) run.advance(50 * LOOP_MS);
      return ok;
    });
    // `runForever` ends when it next waits after the second loop has been sent.
    const deps: SimulatorDependencies = {
      ...run.deps,
      sleep: (ms) => (run.sent.length >= 2 * batches ? Promise.reject(STOP) : run.deps.sleep(ms)),
    };
    const started = loopNumberAt(deps.clock.now());

    await expect(runForever(deps)).rejects.toBe(STOP);

    const second = JSON.parse(run.sent[batches]?.body ?? '{}') as {
      events: { deviceSeq: number }[];
    };
    const now = planLoop(started + 50)[0]?.events[0]?.deviceSeq;
    expect(second.events[0]?.deviceSeq).toBe(now);
    expect(run.sent).toHaveLength(2 * batches);
  });
});
