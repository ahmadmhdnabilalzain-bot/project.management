import type { NcrDetail } from '@pm/contracts';
import { RecordCommands } from '../record.commands.js';

/** The idempotent writes of non-conformance reports. */
export class NcrCommands extends RecordCommands<NcrDetail> {}
