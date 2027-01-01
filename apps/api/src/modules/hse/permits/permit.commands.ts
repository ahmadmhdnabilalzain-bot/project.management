/** The writes of a permit, answered with the permit as it is after them. */
import type { PermitDetail } from '@pm/contracts';
import type { IdempotencyService } from '../../../platform/idempotency/index.js';
import { type Answered as AnsweredAs, IdempotentCommands } from '../hse.commands.js';
import type { PermitReads } from './permit.read.js';

export type Answered = AnsweredAs<PermitDetail>;

export class PermitCommands extends IdempotentCommands<PermitDetail> {
  constructor(reads: PermitReads, idempotency: Pick<IdempotencyService, 'execute'>) {
    super((tx, caller, id) => reads.detail(tx, caller, id), idempotency);
  }
}
