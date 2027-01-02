import type { Clock } from '../../platform/events/clock.js';
import {
  INGEST_RESULT_STATUSES,
  type IngestResponse,
} from '../attendance-devices/ingest.schema.js';
import {
  buildIngestRequest,
  type DeviceKey,
  type IngestRoute,
  type IngestTransport,
  sendBatch,
  SimulatorIngestError,
} from './device-client.js';
import type { Provisioned } from './provision.js';
import { LOOP_MS, loopNumberAt, planLoop, type ScriptedBatch } from './scenario.js';

export interface SimulatorDependencies {
  readonly provisioned: Provisioned;
  readonly transport: IngestTransport;
  readonly clock: Clock;
  readonly sleep: (ms: number) => Promise<void>;
  readonly logger: {
    info(context: object, message: string): void;
    error(context: object, message: string): void;
  };
}

interface Delivery {
  readonly route: IngestRoute;
  readonly answer: IngestResponse;
}

/** Posts a batch; a revoked device's batch goes to the quarantine route instead, as designed. */
async function deliver(
  deps: SimulatorDependencies,
  key: DeviceKey,
  batch: ScriptedBatch,
): Promise<Delivery> {
  const post = async (route: IngestRoute): Promise<Delivery> => {
    const { workerRefs } = deps.provisioned;
    const request = buildIngestRequest(key, batch, workerRefs, deps.clock.now(), route);
    return { route, answer: await sendBatch(deps.transport, request, batch.step) };
  };
  try {
    return await post('ingest');
  } catch (error) {
    if (!(error instanceof SimulatorIngestError && error.deviceRevoked)) throw error;
    return post('quarantine');
  }
}

/**
 * Sends one batch and logs what became of it, in numbers only: no reference, no name. False when
 * it failed: the failure is logged and the next batch is sent all the same, so that one bad answer
 * does not stop the other gate.
 */
async function upload(deps: SimulatorDependencies, batch: ScriptedBatch): Promise<boolean> {
  const key = deps.provisioned.keys[batch.device];
  if (key.secret.length === 0) return true;
  const context = { device: batch.device, step: batch.step };
  try {
    const { route, answer } = await deliver(deps, key, batch);
    const counts = Object.fromEntries(
      INGEST_RESULT_STATUSES.map((status) => [
        status,
        answer.results.filter((result) => result.status === status).length,
      ]),
    );
    deps.logger.info({ ...context, route, ...counts }, 'simulated gate batch sent');
    return true;
  } catch (error) {
    deps.logger.error({ ...context, err: error }, 'simulated gate batch failed');
    return false;
  }
}

/**
 * One whole loop, each batch at its time. A batch whose time has passed is sent at once. Answers
 * how many batches failed.
 */
export async function runLoop(deps: SimulatorDependencies, loop: number): Promise<number> {
  let failed = 0;
  for (const batch of planLoop(loop)) {
    const wait = batch.sendAt.getTime() - deps.clock.now().getTime();
    if (wait > 0) await deps.sleep(wait);
    if (!(await upload(deps, batch))) failed += 1;
  }
  return failed;
}

/** The last loop that is over: every event of it lies in the past, so it can be sent at once. */
export const lastFullLoop = (now: Date): number => loopNumberAt(new Date(now.getTime() - LOOP_MS));

/**
 * Loop after loop, until the process is stopped. After a long pause it goes on with the loop of
 * the moment: the missed ones are not all sent at once.
 */
export async function runForever(deps: SimulatorDependencies): Promise<never> {
  for (
    let loop = loopNumberAt(deps.clock.now());
    ;
    loop = Math.max(loop + 1, loopNumberAt(deps.clock.now()))
  ) {
    await runLoop(deps, loop);
  }
}
