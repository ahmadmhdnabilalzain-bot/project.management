/** The idempotent POSTs that change a requirement and answer with it. */
import type { AuthorityRequirement } from '@pm/contracts';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { IdempotencyService } from '../../../platform/idempotency/index.js';
import { type Answered as Reply, runIdempotentPost } from '../idempotent-post.js';
import type { Caller } from './authority.access.js';
import type { AuthorityRegisterReads } from './authority-register.read.js';

export type Answered = Reply<AuthorityRequirement>;

export interface Command {
  readonly caller: Caller;
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
  readonly routeTemplate: string;
  readonly requirementId: string;
  readonly body: unknown;
  readonly authorise: () => void;
  readonly work: (tx: TenantTransaction) => Promise<void>;
}

export class AuthorityRegisterCommands {
  constructor(
    private readonly reads: Pick<AuthorityRegisterReads, 'detail'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  run({ requirementId, work, ...command }: Command): Promise<Answered> {
    const { caller } = command;
    return runIdempotentPost(this.idempotency, {
      ...command,
      pathParams: { projectId: caller.projectId, requirementId },
      status: 200,
      work: async (tx) => {
        await work(tx);
        return this.reads.detail(tx, caller, requirementId);
      },
    });
  }
}
