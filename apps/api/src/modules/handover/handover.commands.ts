/** The routes done at most once per key (conventions section 4), each in one transaction. */
import {
  type CloseoutItemDetail,
  type CloseoutReason,
  type CreateCloseoutItem,
  createCloseoutItemRoute,
  reopenCloseoutItemRoute,
  type RequestCloseoutDueDate,
  requestCloseoutDueDateRoute,
  requestCloseoutWaiverRoute,
  type SubmitCloseoutItem,
  submitCloseoutItemRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { CloseoutExceptionService } from './closeout-exception.service.js';
import type { CloseoutItemService } from './closeout-item.service.js';
import type { CloseoutSubmissionService } from './closeout-submission.service.js';
import type { HandoverAccess, HandoverCaller, HandoverRecord } from './handover.access.js';
import { handoverForbidden } from './handover.errors.js';

export interface HandoverCommand {
  readonly caller: HandoverCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface HandoverCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

export class HandoverCommands {
  constructor(
    private readonly items: Pick<CloseoutItemService, 'create'>,
    private readonly submissions: Pick<CloseoutSubmissionService, 'submit'>,
    private readonly exceptions: Pick<
      CloseoutExceptionService,
      'requestWaiver' | 'requestDueDate' | 'reopen'
    >,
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

  requestDueDate(
    command: HandoverCommand,
    itemId: string,
    body: RequestCloseoutDueDate,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:submit');
    const route = { template: requestCloseoutDueDateRoute.path, params: { itemId }, body };
    return this.run(command, route, (tx) =>
      this.exceptions.requestDueDate(tx, command.caller, itemId, body),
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
    { caller, scope, headers }: HandoverCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<CloseoutItemDetail>,
  ): Promise<HandoverCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const request = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId: caller.projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: route.template,
        pathParams: { projectId: caller.projectId, ...route.params },
        body: route.body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const item = await work(tx);
      const location = servedPath(`/v1/projects/${caller.projectId}/closeout-items/${item.id}`);
      return {
        status: 201,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(item.rowVersion),
          location,
        },
        body: item,
      };
    });
  }
}
