/** The routes done at most once per key (conventions section 4), each in one transaction. */
import {
  type CloseoutItemDetail,
  type CloseoutReason,
  type CreateCloseoutItem,
  createCloseoutItemRoute,
  reopenCloseoutItemRoute,
  requestCloseoutWaiverRoute,
  type SubmitCloseoutItem,
  submitCloseoutItemRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { IdempotencyService } from '../../platform/idempotency/index.js';
import type { CloseoutExceptionService } from './closeout-exception.service.js';
import type { CloseoutItemService } from './closeout-item.service.js';
import type { CloseoutSubmissionService } from './closeout-submission.service.js';
import type { HandoverAccess, HandoverRecord } from './handover.access.js';
import { handoverForbidden } from './handover.errors.js';
import {
  type HandoverCommand,
  type HandoverCommandResult,
  type OnceRoute,
  runOnce,
} from './handover.idempotency.js';

export type { HandoverCommand, HandoverCommandResult };

export class HandoverCommands {
  constructor(
    private readonly items: Pick<CloseoutItemService, 'create'>,
    private readonly submissions: Pick<CloseoutSubmissionService, 'submit'>,
    private readonly exceptions: Pick<CloseoutExceptionService, 'requestWaiver' | 'reopen'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly access: Pick<HandoverAccess, 'may'>,
  ) {}

  create(command: HandoverCommand, body: CreateCloseoutItem): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:create', { disciplineCode: body.disciplineCode });
    const route = { template: createCloseoutItemRoute.path, params: {}, body };
    return this.run(command, route, (tx) => this.items.create(tx, command.caller, body));
  }

  submit(
    command: HandoverCommand,
    itemId: string,
    body: SubmitCloseoutItem,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:submit');
    const route = { template: submitCloseoutItemRoute.path, params: { itemId }, body };
    return this.run(command, route, (tx) =>
      this.submissions.submit(tx, command.caller, itemId, body),
    );
  }

  requestWaiver(
    command: HandoverCommand,
    itemId: string,
    body: CloseoutReason,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:create');
    const route = { template: requestCloseoutWaiverRoute.path, params: { itemId }, body };
    return this.run(command, route, (tx) =>
      this.exceptions.requestWaiver(tx, command.caller, itemId, body),
    );
  }

  reopen(
    command: HandoverCommand,
    itemId: string,
    body: CloseoutReason,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:reopen');
    const route = { template: reopenCloseoutItemRoute.path, params: { itemId }, body };
    return this.run(command, route, (tx) =>
      this.exceptions.reopen(tx, command.caller, itemId, body),
    );
  }

  /** Before the key is looked up, so a replay is refused to whoever lost the permission. */
  private assertStill(
    { caller }: HandoverCommand,
    permission: Permission,
    record?: HandoverRecord,
  ): void {
    if (!this.access.may(caller, permission, record)) throw handoverForbidden();
  }

  private run(
    command: HandoverCommand,
    route: Omit<OnceRoute, 'collection' | 'status'>,
    work: (tx: TenantTransaction) => Promise<CloseoutItemDetail>,
  ): Promise<HandoverCommandResult> {
    const once: OnceRoute = { ...route, collection: 'closeout-items', status: 201 };
    return runOnce(this.idempotency, command, once, work);
  }
}
