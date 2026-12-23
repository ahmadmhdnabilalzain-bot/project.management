import type { Database } from '../../../platform/database/database.js';
import { restartCanonicalCopy } from '../../../platform/documents/jobs/request-canonical-copy.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { CopyRequests } from './submittal.commands.js';

/**
 * Sends the request again for copies that stayed queued, so that asking to submit is also what
 * gets a stuck file going. A job that is being made, or was asked for a moment ago, is left alone.
 */
export function copyRequests(database: Pick<Database, 'withScope'>, outbox: Outbox): CopyRequests {
  return {
    askAgain: (scope, attachmentIds) =>
      database.withScope(scope, async (tx) => {
        for (const id of attachmentIds) await restartCanonicalCopy(tx, outbox, id);
      }),
  };
}
