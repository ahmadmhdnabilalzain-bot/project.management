/**
 * The two `POST` routes, at most once per key (conventions section 4): key, fingerprint, replay,
 * and one participant-scoped transaction around the services. A stored answer is a header or a
 * role, never an amount.
 */
import {
  addContractPartyRoute,
  type AppendContractDate,
  appendContractDateRoute,
  type ContractParty,
  createContractRoute,
  type CreateContract,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractDates } from './contract-dates.service.js';
import type { ContractDecisions } from './contract-decisions.js';
import { atCommit } from './contract-errors.js';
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
    private readonly decisions: Pick<ContractDecisions, 'require'>,
    private readonly dates: ContractDates,
  ) {}

  create(command: ContractCommand, body: CreateContract): Promise<ContractCommandResult> {
    // Decided before the key is looked up, so a replay is refused to whoever lost the permission.
    this.decisions.require(command.caller, 'contract:create');
    const route = { template: createContractRoute.path, params: {}, body };
    return this.run(command, route, async (tx) => {
      const created = await this.register.create(tx, command.caller, body);
      if (body.commercial !== undefined) {
        await this.money.setValue(tx, command.caller, created.id, body.commercial, undefined);
      }
      const location = contractPath(command.caller.projectId, created.id);
      return { body: created, rowVersion: created.rowVersion, location };
    });
  }

  addParty(
    command: ContractCommand,
    contractId: string,
    body: ContractParty,
  ): Promise<ContractCommandResult> {
    this.decisions.require(command.caller, 'contract:edit', contractId);
    const route = { template: addContractPartyRoute.path, params: { contractId }, body };
    return this.run(command, route, async (tx) => {
      const rowVersion = await this.register.addParty(tx, command.caller, contractId, body);
      const contractUrl = contractPath(command.caller.projectId, contractId);
      const location = `${contractUrl}/parties/${body.participantId}/roles/${body.role}`;
      return { body, rowVersion, location };
    });
  }

  appendDate(
    command: ContractCommand,
    contractId: string,
    body: AppendContractDate,
  ): Promise<ContractCommandResult> {
    this.decisions.require(command.caller, 'contract:edit', contractId);
    const route = { template: appendContractDateRoute.path, params: { contractId }, body };
    const ifMatch = (): number => parseIfMatch(command.headers['if-match']);
    return this.run(command, route, async (tx) => {
      const { caller } = command;
      const { dates, rowVersion } = await this.dates.append(tx, caller, contractId, body, ifMatch);
      const location = `${contractPath(caller.projectId, contractId)}/dates`;
      return { body: dates, rowVersion, location };
    });
  }

  private run(
    { caller, scope, headers }: ContractCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<Created>,
  ): Promise<ContractCommandResult> {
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
    return atCommit(() =>
      this.idempotency.execute(request, async (tx) => {
        const created = await work(tx);
        return {
          status: HTTP_CREATED,
          headers: {
            'content-type': 'application/json',
            location: created.location,
            etag: formatRowVersionEtag(created.rowVersion),
          },
          body: created.body,
        };
      }),
    );
  }
}

interface Created {
  readonly body: unknown;
  readonly rowVersion: number;
  readonly location: string;
}

const contractPath = (projectId: string, contractId: string): string =>
  servedPath(`/v1/projects/${projectId}/contracts/${contractId}`);
