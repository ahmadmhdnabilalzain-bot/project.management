/** The routes of a certificate that are done at most once per key, each in one transaction. */
import {
  type CreateToc,
  createTocRoute,
  requestTocRoute,
  type TocDetail,
  withdrawTocRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { IdempotencyService } from '../../../platform/idempotency/index.js';
import type { HandoverAccess } from '../handover.access.js';
import { handoverForbidden } from '../handover.errors.js';
import {
  type HandoverCommand,
  type HandoverCommandResult,
  type OnceRoute,
  runOnce,
} from '../handover.idempotency.js';
import type { TocService } from './toc.service.js';

export class TocCommands {
  constructor(
    private readonly tocs: Pick<TocService, 'create' | 'get' | 'request' | 'withdraw'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly access: Pick<HandoverAccess, 'may'>,
    private readonly database: Pick<Database, 'withScope'>,
  ) {}

  create(command: HandoverCommand, body: CreateToc): Promise<HandoverCommandResult> {
    this.assertStill(command, 'toc:create');
    const route = { template: createTocRoute.path, params: {}, body };
    return this.run(command, { ...route, status: 201 }, (tx) =>
      this.tocs.create(tx, command.caller, body),
    );
  }

  request(command: HandoverCommand, tocId: string): Promise<HandoverCommandResult> {
    this.assertStill(command, 'toc:submit');
    const route = { template: requestTocRoute.path, params: { tocId }, body: {} };
    return this.run(command, { ...route, status: 200 }, (tx) =>
      this.tocs.request(tx, command.caller, tocId),
    );
  }

  withdraw(command: HandoverCommand, tocId: string): Promise<HandoverCommandResult> {
    this.assertStill(command, 'toc:submit');
    const route = { template: withdrawTocRoute.path, params: { tocId }, body: {} };
    return this.run(command, { ...route, status: 200 }, (tx) =>
      this.tocs.withdraw(tx, command.caller, tocId),
    );
  }

  /** Before the key is looked up, so a replay is refused to whoever lost the permission. */
  private assertStill({ caller }: HandoverCommand, permission: Permission): void {
    if (!this.access.may(caller, permission)) throw handoverForbidden();
  }

  private run(
    command: HandoverCommand,
    route: Omit<OnceRoute, 'collection'>,
    work: (tx: TenantTransaction) => Promise<TocDetail>,
  ): Promise<HandoverCommandResult> {
    const { idempotency, database, tocs } = this;
    const reread = (tx: TenantTransaction, id: string) => tocs.get(tx, command.caller, id);
    const once = { idempotency, database, reread };
    return runOnce(once, command, { ...route, collection: 'tocs' }, work);
  }
}
