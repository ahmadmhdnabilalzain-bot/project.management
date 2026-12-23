import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { confinementProblem } from '../../process/confine.js';
import { CANONICAL_COPY_CONSUMER } from './canonical-copy.consumer.js';
import { DOCUMENT_RENDER_CONSUMER } from './document-render.consumer.js';
import { DXF_CONVERSION_CONSUMER } from './dxf-conversion.consumer.js';

/**
 * The jobs that start a program on an uploaded file. A rendering is one of them: a stamped copy
 * and a plain document share its queue.
 */
const READS_UPLOADS: ReadonlySet<string> = new Set([
  CANONICAL_COPY_CONSUMER,
  DOCUMENT_RENDER_CONSUMER,
  DXF_CONVERSION_CONSUMER,
]);

/**
 * Where those programs cannot be confined, their jobs are not taken at all: they wait in the
 * queue, spend no attempt, and run once the server is put right and the worker restarted.
 */
export async function consumersThisServerCanRun(
  consumers: readonly ConsumerDefinition[],
  logger: { error(fields: object, message: string): void },
  probe: () => Promise<string | null> = confinementProblem,
): Promise<readonly ConsumerDefinition[]> {
  const held = consumers.filter(({ name }) => READS_UPLOADS.has(name));
  if (held.length === 0) return consumers;
  const problem = await probe();
  if (problem === null) return consumers;
  logger.error(
    { code: 'CONFINEMENT_UNAVAILABLE', held: held.map(({ name }) => name) },
    `${problem} Their jobs stay queued until it can.`,
  );
  return consumers.filter((consumer) => !held.includes(consumer));
}
