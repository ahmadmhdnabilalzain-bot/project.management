/**
 * The two `POST` routes that make a record, at most once per key (conventions section 4): key,
 * fingerprint, replay, and one participant-scoped transaction around the service. The two file
 * routes need no key: loading the same file again leaves the bill as it is.
 */
import {
  type BoqItemInput,
  createBoqBillRoute,
  createBoqCommentRoute,
  type RaiseBoqComment,
  createBoqItemRoute,
  createBoqRevisionRoute,
  submitBoqBillRoute,
  type CreateBoqBill,
} from '@pm/contracts';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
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
import type { BoqAccess, BoqCaller } from './boq.access.js';
import { boqForbidden } from './boq.errors.js';
import type { BoqService } from './boq.service.js';

export interface BoqCommand {
  readonly caller: BoqCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

interface Created {
  readonly body: unknown;
  readonly location: string;
  readonly rowVersion?: number;
}

export interface BoqCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

const HTTP_CREATED = 201;

const BILL_STEPS = {
  submit: { template: submitBoqBillRoute.path, permission: 'boq:submit' },
  revise: { template: createBoqRevisionRoute.path, permission: 'boq:edit' },
} as const;

export class BoqCommands {
  constructor(
    private readonly bills: BoqService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly access: Pick<BoqAccess, 'may'>,
    private readonly database: Pick<Database, 'withScope'>,
  ) {}

  createBill(command: BoqCommand, body: CreateBoqBill): Promise<BoqCommandResult> {
    // Decided before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.access.may(command.caller, 'boq:create')) throw boqForbidden();
    const route = { template: createBoqBillRoute.path, params: {}, body };
    return this.run(command, route, async (tx) => {
      const bill = await this.bills.create(tx, command.caller, body);
      return { body: bill, location: billPath(command.caller.projectId, bill.id) };
    });
  }

  /**
   * The bill is looked for before the key, so that another company hears "not found", and a person
   * who lost the permission is refused a replay.
   */
  async addItem(
    command: BoqCommand,
    billId: string,
    body: BoqItemInput,
  ): Promise<BoqCommandResult> {
    await this.database.withScope(command.scope, (tx) =>
      this.bills.read(tx, command.caller, billId, 'boq:edit'),
    );
    const route = { template: createBoqItemRoute.path, params: { billId }, body };
    return this.run(command, route, async (tx) => {
      const item = await this.bills.addItem(tx, command.caller, billId, body);
      const location = `${billPath(command.caller.projectId, billId)}/items/${item.id}`;
      return { body: item, location, rowVersion: item.rowVersion };
    });
  }

  /** Send the draft, or open the next revision. The answer is the bill as it then is. */
  async onBill(
    command: BoqCommand,
    billId: string,
    step: 'submit' | 'revise',
    work: (tx: TenantTransaction) => Promise<void>,
  ): Promise<BoqCommandResult> {
    // The bill is looked for before the key, as for an item.
    await this.database.withScope(command.scope, (tx) =>
      this.bills.read(tx, command.caller, billId, 'boq:view'),
    );
    const { template, permission } = BILL_STEPS[step];
    if (!this.access.may(command.caller, permission)) throw boqForbidden();
    const route = { template, params: { billId }, body: {} };
    return this.run(command, route, async (tx) => {
      await work(tx);
      const bill = await this.bills.get(tx, command.caller, billId);
      return { body: bill, location: billPath(command.caller.projectId, billId) };
    });
  }

  /** A comment on the revision under review, at most once per key. */
  async raiseComment(
    command: BoqCommand,
    billId: string,
    body: RaiseBoqComment,
    work: (tx: TenantTransaction) => Promise<{ id: string; rowVersion: number }>,
  ): Promise<BoqCommandResult> {
    await this.database.withScope(command.scope, (tx) =>
      this.bills.read(tx, command.caller, billId, 'boq:view'),
    );
    const mayRaise = (['boq:review', 'boq:approve'] as const).some((permission) =>
      this.access.may(command.caller, permission),
    );
    if (!mayRaise) throw boqForbidden();
    const route = { template: createBoqCommentRoute.path, params: { billId }, body };
    return this.run(command, route, async (tx) => {
      const comment = await work(tx);
      const location = `${billPath(command.caller.projectId, billId)}/comments/${comment.id}`;
      return { body: comment, location, rowVersion: comment.rowVersion };
    });
  }

  private run(
    { caller, scope, headers }: BoqCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<Created>,
  ): Promise<BoqCommandResult> {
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
      const created = await work(tx);
      return {
        status: HTTP_CREATED,
        headers: {
          'content-type': 'application/json',
          location: created.location,
          ...(created.rowVersion === undefined
            ? {}
            : { etag: formatRowVersionEtag(created.rowVersion) }),
        },
        body: created.body,
      };
    });
  }
}

const billPath = (projectId: string, billId: string): string =>
  servedPath(`/v1/projects/${projectId}/boq-bills/${billId}`);
