import type { ItpDetail } from '@pm/contracts';
import { RecordCommands } from '../record.commands.js';

/** The idempotent writes of inspection and test plans. */
export class ItpCommands extends RecordCommands<ItpDetail> {}
