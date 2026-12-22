/**
 * The two `POST` routes, at most once per key (conventions section 4): key, fingerprint, replay,
 * and one participant-scoped transaction around the services. A stored answer is a header or a
 * role, never an amount.
 */
import {
  addContractPartyRoute,
  type ContractParty,
  createContractRoute,
  type CreateContract,
} from '@pm/contracts';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractMoneyService } from './contract-money.service.js';
import type { ContractRegisterService } from './contract-register.service.js';

export interface ContractCommand {
  readonly caller: ContractCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface ContractCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

const HTTP_CREATED = 201;

export class ContractCommands {
  constructor(
    private readonly register: ContractRegisterService,
    private readonly money: ContractMoneyService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  create(command: ContractCommand, body: CreateContract): Promise<ContractCommandResult> {
    const route = { template: createContractRoute.path, params: {}, body };
    return this.run(command, route, async (tx) => {
      const created = await this.register.create(tx, command.caller, body);
      if (body.commercial !== undefined) {
        await this.money.setValue(tx, command.caller, created.id, body.commercial, undefined);
      }
      return created;
    });
  }

  addParty(
    command: ContractCommand,
    contractId: string,
    body: ContractParty,
  ): Promise<ContractCommandResult> {
    const route = { template: addContractPartyRoute.path, params: { contractId }, body };
    return this.run(command, route, (tx) =>
      this.register.addParty(tx, command.caller, contractId, body),
    );
  }

  private run(
    { caller, scope, headers }: ContractCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<ContractCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    return this.idempotency.execute(
      {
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
      },
      async (tx) => ({
        status: HTTP_CREATED,
        headers: { 'content-type': 'application/json' },
        body: await work(tx),
      }),
    );
  }
}
