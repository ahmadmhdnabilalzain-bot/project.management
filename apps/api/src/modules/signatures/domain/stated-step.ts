import { z } from 'zod';

const stated = z.object({ context: z.object({ stepId: z.uuid(), outcome: z.string() }) });

/**
 * Where in a workflow a signature was made, as its sealed statement says. Every signature made so
 * far is of a step decision, so a statement without one is an error and not an empty answer.
 */
export function statedStepOf(statement: Buffer): {
  readonly stepId: string;
  readonly outcome: string;
} {
  return stated.parse(JSON.parse(statement.toString('utf8'))).context;
}
