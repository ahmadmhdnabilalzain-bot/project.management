import { projects } from '../../src/platform/database/schema/index.js';
import {
  defineConsumer,
  type ConsumerDefinition,
} from '../../src/platform/events/consumers/define-consumer.js';
import type { ConsumerHandler } from '../../src/platform/events/consumers/handler.js';

/** The submittal id inside a `workflow.closed.v1` payload. */
export function recordIdOf(payload: Record<string, unknown>): string {
  return (payload['record_ref'] as { id: string }).id;
}

/**
 * A consumer as a module would declare it, for tests only. It shows the whole API:
 * a name, an exact subscription, an `ordering`, who it runs as, a `scope`, and a
 * handler that does its work through `tx` (tenant bound, in the same transaction as
 * the inbox row). Its effect is one `projects` row named after the submittal in the
 * event, so a test can count how often the event was applied.
 */
export function exampleConsumer(
  name: string,
  overrides: { readonly handler?: ConsumerHandler; readonly maxAttempts?: number } = {},
): ConsumerDefinition {
  return defineConsumer({
    name,
    module: 'workflow',
    subscribes: ['workflow.closed.v1'],
    ordering: 'none',
    runAs: { systemCapability: 'test.apply_workflow_outcome' },
    scope: 'project',
    concurrency: 2,
    maxAttempts: overrides.maxAttempts ?? 3,
    handler:
      overrides.handler ??
      (async ({ tx, event }) => {
        await tx
          .insert(projects)
          .values({ tenantId: event.envelope.tenantId, name: recordIdOf(event.payload) });
      }),
  });
}
