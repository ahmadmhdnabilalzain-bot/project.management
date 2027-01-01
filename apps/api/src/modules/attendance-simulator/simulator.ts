import type { Clock } from '../../platform/events/clock.js';
import { INGEST_RESULT_STATUSES } from '../attendance-devices/ingest.schema.js';
import { buildIngestRequest, type IngestTransport, sendBatch } from './device-client.js';
import type { Provisioned } from './provision.js';
import { LOOP_MS, loopNumberAt, planLoop, type ScriptedBatch } from './scenario.js';

export interface SimulatorDependencies {
  readonly provisioned: Provisioned;
  readonly transport: IngestTransport;
  readonly clock: Clock;
  readonly sleep: (ms: number) => Promise<void>;
  readonly logger: { info(context: object, message: string): void };
}

/** Sends one batch and logs what became of it, in numbers only: no reference, no name. */
async function upload(deps: SimulatorDependencies, batch: ScriptedBatch): Promise<void> {
  const key = deps.provisioned.keys[batch.device];
  if (key.secret.length === 0) return;
  const request = buildIngestRequest(key, batch, deps.provisioned.workerRefs, deps.clock.now());
  const answer = await sendBatch(deps.transport, request, batch.step);
  const counts = Object.fromEntries(
    INGEST_RESULT_STATUSES.map((status) => [
      status,
      answer.results.filter((result) => result.status === status).length,
    ]),
  );
  deps.logger.info(
    { device: batch.device, step: batch.step, ...counts },
    'simulated gate batch sent',
  );
}

/** One whole loop, each batch at its time. A batch whose time has passed is sent at once. */
export async function runLoop(deps: SimulatorDependencies, loop: number): Promise<void> {
  for (const batch of planLoop(loop)) {
    const wait = batch.sendAt.getTime() - deps.clock.now().getTime();
    if (wait > 0) await deps.sleep(wait);
    await upload(deps, batch);
  }
}

/** The last loop that is over: every event of it lies in the past, so it can be sent at once. */
export const lastFullLoop = (now: Date): number => loopNumberAt(new Date(now.getTime() - LOOP_MS));

/** Loop after loop, until the process is stopped. */
export async function runForever(deps: SimulatorDependencies): Promise<never> {
  for (let loop = loopNumberAt(deps.clock.now()); ; loop += 1) {
    await runLoop(deps, loop);
  }
}
