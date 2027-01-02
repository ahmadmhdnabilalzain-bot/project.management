/** The routes done at most once per key (conventions section 4), each in one transaction. */
import {
  type CloseoutItemDetail,
  type CloseoutReason,
  type CreateCloseoutItem,
  createCloseoutItemRoute,
  type HandoverPackageIssue,
  type IssueHandoverPackage,
  issueHandoverPackageRoute,
  type RecordHandoverAttestation,
  recordHandoverAttestationRoute,
  revokeHandoverAttestationRoute,
  reopenCloseoutItemRoute,
  type RequestCloseoutDueDate,
  requestCloseoutDueDateRoute,
  requestCloseoutWaiverRoute,
  type SubmitCloseoutItem,
  submitCloseoutItemRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { IdempotencyService } from '../../platform/idempotency/index.js';
import type { CloseoutExceptionService } from './closeout-exception.service.js';
import * as repository from './closeout-item.repository.js';
import type { CloseoutItemService } from './closeout-item.service.js';
import type { CloseoutSubmissionService } from './closeout-submission.service.js';
import type { HandoverAttestationService } from './handover-attestation.service.js';
import type { HandoverPackageIssueService } from './handover-package-issue.service.js';
import type { HandoverAccess, HandoverRecord } from './handover.access.js';
import { handoverForbidden, handoverNotFound } from './handover.errors.js';
import {
  type HandoverCommand,
  type HandoverCommandResult,
  runOnce,
  type OnceRoute,
} from './handover.idempotency.js';

export interface HandoverCommandDependencies {
  readonly items: Pick<CloseoutItemService, 'create' | 'get'>;
  readonly submissions: Pick<CloseoutSubmissionService, 'submit'>;
  readonly exceptions: Pick<
    CloseoutExceptionService,
    'requestWaiver' | 'requestDueDate' | 'reopen'
  >;
  readonly attestations: Pick<HandoverAttestationService, 'record' | 'revoke'>;
  readonly packageIssues: Pick<HandoverPackageIssueService, 'issue'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly access: Pick<HandoverAccess, 'may'>;
  readonly database: Pick<Database, 'withScope'>;
}

export class HandoverCommands {
  constructor(private readonly deps: HandoverCommandDependencies) {}

  create(command: HandoverCommand, body: CreateCloseoutItem): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:create', { disciplineCode: body.disciplineCode });
    const route = {
      template: createCloseoutItemRoute.path,
      params: {},
      body,
      collection: 'closeout-items',
      status: 201,
    } as const;
    return runOnce(this.itemsOnce(command), command, route, (tx) =>
      this.deps.items.create(tx, command.caller, body),
    );
  }

  async submit(
    command: HandoverCommand,
    itemId: string,
    body: SubmitCloseoutItem,
  ): Promise<HandoverCommandResult> {
    await this.assertStillOnItem(command, 'closeout:submit', itemId);
    const route = { template: submitCloseoutItemRoute.path, itemId, body };
    return this.onItem(command, route, (tx) =>
      this.deps.submissions.submit(tx, command.caller, itemId, body),
    );
  }

  async requestWaiver(
    command: HandoverCommand,
    itemId: string,
    body: CloseoutReason,
  ): Promise<HandoverCommandResult> {
    await this.assertStillOnItem(command, 'closeout:create', itemId);
    const route = { template: requestCloseoutWaiverRoute.path, itemId, body };
    return this.onItem(command, route, (tx) =>
      this.deps.exceptions.requestWaiver(tx, command.caller, itemId, body),
    );
  }

  async requestDueDate(
    command: HandoverCommand,
    itemId: string,
    body: RequestCloseoutDueDate,
  ): Promise<HandoverCommandResult> {
    await this.assertStillOnItem(command, 'closeout:submit', itemId);
    const route = { template: requestCloseoutDueDateRoute.path, itemId, body };
    return this.onItem(command, route, (tx) =>
      this.deps.exceptions.requestDueDate(tx, command.caller, itemId, body),
    );
  }

  async reopen(
    command: HandoverCommand,
    itemId: string,
    body: CloseoutReason,
  ): Promise<HandoverCommandResult> {
    await this.assertStillOnItem(command, 'closeout:reopen', itemId);
    const route = { template: reopenCloseoutItemRoute.path, itemId, body };
    return this.onItem(command, route, (tx) =>
      this.deps.exceptions.reopen(tx, command.caller, itemId, body),
    );
  }

  recordAttestation(
    command: HandoverCommand,
    body: RecordHandoverAttestation,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'toc:approve');
    const route = {
      template: recordHandoverAttestationRoute.path,
      params: {},
      body,
      collection: 'handover-attestations',
      status: 201,
    } as const;
    return this.answerUnversioned(command, route, async (tx) => {
      const made = await this.deps.attestations.record(tx, command.caller, body);
      return { ...made, rowVersion: 1 };
    });
  }

  revokeAttestation(
    command: HandoverCommand,
    attestationId: string,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'toc:approve');
    const route = {
      template: revokeHandoverAttestationRoute.path,
      params: { attestationId },
      body: {},
      collection: 'handover-attestations',
      status: 200,
    } as const;
    return this.answerUnversioned(command, route, async (tx) => {
      const taken = await this.deps.attestations.revoke(tx, command.caller, attestationId);
      return { ...taken, rowVersion: 2 };
    });
  }

  issuePackage(
    command: HandoverCommand,
    body: IssueHandoverPackage,
  ): Promise<HandoverCommandResult> {
    this.assertStill(command, 'closeout:submit');
    this.assertStill(command, 'transmittal:send');
    const route = {
      template: issueHandoverPackageRoute.path,
      params: {},
      body,
      collection: 'handover-package-issues',
      status: 201,
    } as const;
    return this.answerUnversioned(command, route, async (tx) => {
      const issued: HandoverPackageIssue = await this.deps.packageIssues.issue(
        tx,
        command.caller,
        body,
      );
      return { ...issued, rowVersion: 1 };
    });
  }

  /**
   * The stored answer carries a version for its ETag. An attestation or a package issue has none
   * in its contract, which is strict, so it is taken out again before the answer is sent.
   */
  private async answerUnversioned<T extends { readonly id: string }>(
    command: HandoverCommand,
    route: OnceRoute,
    work: (tx: TenantTransaction) => Promise<T & { rowVersion: number }>,
  ): Promise<HandoverCommandResult> {
    const result = await runOnce(this.storedWhole(), command, route, work);
    const { rowVersion: _, ...body } = result.response.body as Record<string, unknown>;
    return { ...result, response: { ...result.response, body } };
  }

  private itemsOnce({ caller }: HandoverCommand) {
    const { idempotency, database, items } = this.deps;
    return {
      idempotency,
      database,
      reread: (tx: TenantTransaction, id: string) => items.get(tx, caller, id),
    };
  }

  /** These records are a few hundred characters, so their answers are always stored. */
  private storedWhole() {
    const { idempotency, database } = this.deps;
    const reread = () => Promise.reject(new Error('The answer is stored whole.'));
    return { idempotency, database, reread };
  }

  /** Before the key is looked up, so a replay is refused to whoever lost the permission. */
  private assertStill(
    { caller }: HandoverCommand,
    permission: Permission,
    record?: HandoverRecord,
  ): void {
    if (!this.deps.access.may(caller, permission, record)) throw handoverForbidden();
  }

  /**
   * The same for a route on one item: its company and discipline are read first, because a person
   * limited to a discipline holds the permission only on items of that discipline.
   */
  private async assertStillOnItem(
    command: HandoverCommand,
    permission: Permission,
    itemId: string,
  ): Promise<void> {
    const item = await this.deps.database.withScope(command.scope, (tx) =>
      repository.findItem(tx, itemId),
    );
    if (item === undefined) throw handoverNotFound();
    this.assertStill(command, permission, item);
  }

  private onItem(
    command: HandoverCommand,
    route: { template: string; itemId: string; body: unknown },
    work: (tx: TenantTransaction) => Promise<CloseoutItemDetail>,
  ): Promise<HandoverCommandResult> {
    const { template, itemId, body } = route;
    const once = { template, body, collection: 'closeout-items', status: 201 } as const;
    return runOnce(this.itemsOnce(command), command, { ...once, params: { itemId } }, work);
  }
}
