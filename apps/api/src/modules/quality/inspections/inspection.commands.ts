import type { InspectionDetail } from '@pm/contracts';
import { type Answered as RecordAnswered, RecordCommands } from '../record.commands.js';

export type Answered = RecordAnswered<InspectionDetail>;

/** The idempotent writes of inspection requests. */
export class InspectionCommands extends RecordCommands<InspectionDetail> {}
