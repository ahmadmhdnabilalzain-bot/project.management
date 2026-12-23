import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A send of documents to a subcontractor waits for the mail server
 * (docs/design/send-to-subcontractor.md). Ids only: no address, no name, no text.
 */
export const documentSendRequestedV1 = defineEventContract({
  type: 'document_send.requested.v1',
  aggregateType: 'document_send',
  payload: z.strictObject({
    send_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that sends: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
