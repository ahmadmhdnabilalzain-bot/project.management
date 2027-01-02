import type { ItpDetail } from '@pm/contracts';
import { RecordCommands } from '../record.commands.js';

/**
 * What a write stores for a repeated request: which plan it was. A plan with its points can pass
 * the replay store's size limit, and a stored copy would answer a caller who may read it no longer,
 * so the controller reads the plan afresh, as that caller, for the first answer and every repeat.
 */
export type ItpReceipt = Pick<ItpDetail, 'id' | 'rowVersion'>;

/** The idempotent writes of inspection and test plans. */
export class ItpCommands extends RecordCommands<ItpReceipt> {}
