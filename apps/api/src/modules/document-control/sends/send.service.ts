import { randomUUID } from 'node:crypto';
import {
  confirmContactRoute,
  createContactRoute,
  createSendRoute,
  documentSendRequestedV1,
  PROBLEM_CODES,
  retireContactRoute,
  type ConfirmContactBody,
  type Contact,
  type ContactList,
  type CreateContactBody,
  type CreateSendBody,
  type RouteContract,
  type Send,
  type SendFailureCode,
  type SendList,
} from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  assertRowVersionMatches,
  formatRowVersionEtag,
  parseIfMatch,
} from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { reviewSheetsFor, stampedFilesFor } from '../submittals/domain/review-view.js';
import { submittalAccess, submittalResourceOf } from '../submittals/submittal.access.js';
import type { Submittal } from '../submittals/submittal.model.js';
import type { SubmittalRepository } from '../submittals/submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from '../submittals/submittal.schema.js';
import type { ContactAddresses } from './contact-address.js';
import { hidden, sendErrors, tooManySends } from './send.errors.js';
import type { ContactWithNames, SendRepository } from './send.repository.js';

/** A send is larger than a mail server takes long before the upload limit of the platform. */
export const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;
export const MAX_SENDS_PER_HOUR = 60;
const HOUR_MS = 3_600_000;
const ANSWERED = new Set(['approved', 'approved_with_comments', 'returned', 'rejected']);
const CONTACT_RECORD_TYPE = 'subcontractor_contact';

export interface SendCaller {
  readonly principal: Principal;
  readonly scope: RequestScope;
  readonly projectId: string;
}

export interface CommandHeaders {
  readonly keyHeader: string | undefined;
  readonly ifMatch?: string | undefined;
}

export interface SendAnswer<T> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: T;
}

export interface SendDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: SendRepository;
  readonly submittals: Pick<SubmittalRepository, 'find'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Outbox;
  readonly moneyGuard: Pick<MoneyGuard, 'check'>;
  /** Null: no sealing key, so no contact can be added. */
  readonly addresses: ContactAddresses | null;
  readonly now: () => Date;
}

interface Command {
  readonly route: RouteContract;
  readonly pathParams: Record<string, string>;
  readonly body: unknown;
  readonly status: 200 | 201 | 202;
  /** Runs before a stored answer is replayed: a key outlives no permission. */
  readonly allow?: (tx: TenantTransaction) => Promise<void>;
}

/** Contacts at subcontractors and what is sent to them (docs/design/send-to-subcontractor.md). */
export class SubcontractorSends {
  constructor(private readonly deps: SendDependencies) {}

  async listContacts(caller: SendCaller, organisationId?: string): Promise<ContactList> {
    return this.deps.database.withScope(caller.scope, async (tx) => {
      const rows = await this.deps.repository.contacts(
        tx,
        caller.projectId,
        organisationId === undefined ? {} : { organisationId },
      );
      return { data: rows.map((row) => this.contactOf(row, caller)) };
    });
  }

  addContact(
    caller: SendCaller,
    body: CreateContactBody,
    headers: CommandHeaders,
  ): Promise<SendAnswer<Contact>> {
    return this.contactCommand(
      caller,
      headers,
      {
        route: createContactRoute,
        pathParams: { projectId: caller.projectId },
        body,
        status: 201,
      },
      async (tx) => {
        const addresses = this.sealing();
        const { principal, projectId } = caller;
        const company = body.subcontractorOrganisationId;
        if (!(await this.deps.repository.isRecordOnlyParty(tx, projectId, company))) {
          throw sendErrors.notSubcontractorWork(
            'A contact belongs to a company of the project that has no login of its own.',
          );
        }
        this.deps.moneyGuard.check('name', body.name);
        const id = randomUUID();
        const sealed = addresses.seal(body.email, { tenantId: principal.tenantId, contactId: id });
        const added = await this.deps.repository.insertContact(tx, {
          id,
          tenantId: principal.tenantId,
          projectId,
          ownerOrgId: principal.orgId,
          subcontractorOrgId: company,
          name: body.name,
          emailSealed: sealed.sealed,
          sealingKeyId: sealed.keyId,
          emailHash: addresses.hash(body.email),
          createdBy: principal.userId,
        });
        if (!added) throw sendErrors.addressInUse();
        await this.auditContact(tx, caller, 'subcontractor_contact.added', id, {
          subcontractorOrganisationId: company,
        });
        return id;
      },
    );
  }

  confirmContact(
    caller: SendCaller,
    contactId: string,
    body: ConfirmContactBody,
    headers: CommandHeaders,
  ): Promise<SendAnswer<Contact>> {
    const expected = parseIfMatch(headers.ifMatch);
    return this.contactCommand(
      caller,
      headers,
      {
        route: confirmContactRoute,
        pathParams: { projectId: caller.projectId, contactId },
        body,
        status: 200,
      },
      async (tx) => {
        const row = await this.deps.repository.lockContact(tx, caller.projectId, contactId);
        if (row === null) throw hidden();
        if (row.createdBy === caller.principal.userId) throw sendErrors.secondPerson();
        assertRowVersionMatches(expected, row.rowVersion);
        if (row.state !== 'unconfirmed') {
          throw sendErrors.unconfirmed('This contact is not waiting to be confirmed.');
        }
        if (this.sealing().hash(body.email) !== row.emailHash) throw sendErrors.addressMismatch();
        await this.deps.repository.updateContact(tx, contactId, {
          state: 'confirmed',
          confirmedBy: caller.principal.userId,
          confirmedAt: this.deps.now(),
        });
        await this.auditContact(tx, caller, 'subcontractor_contact.confirmed', contactId, {});
        return contactId;
      },
    );
  }

  retireContact(
    caller: SendCaller,
    contactId: string,
    headers: CommandHeaders,
  ): Promise<SendAnswer<Contact>> {
    const expected = parseIfMatch(headers.ifMatch);
    return this.contactCommand(
      caller,
      headers,
      {
        route: retireContactRoute,
        pathParams: { projectId: caller.projectId, contactId },
        body: {},
        status: 200,
      },
      async (tx) => {
        const row = await this.deps.repository.lockContact(tx, caller.projectId, contactId);
        if (row === null) throw hidden();
        assertRowVersionMatches(expected, row.rowVersion);
        if (row.state === 'retired') {
          throw sendErrors.unconfirmed('This contact is already retired.');
        }
        await this.deps.repository.updateContact(tx, contactId, {
          state: 'retired',
          emailSealed: null,
          sealingKeyId: null,
          retiredBy: caller.principal.userId,
          retiredAt: this.deps.now(),
        });
        await this.auditContact(tx, caller, 'subcontractor_contact.retired', contactId, {});
        return contactId;
      },
    );
  }

  async listSends(caller: SendCaller, submittalId: string): Promise<SendList> {
    return this.deps.database.withScope(caller.scope, async (tx) => {
      await this.readable(tx, caller, submittalId);
      return { data: await this.sendsOf(tx, { submittalId }) };
    });
  }

  async send(
    caller: SendCaller,
    submittalId: string,
    body: CreateSendBody,
    headers: CommandHeaders,
  ): Promise<SendAnswer<Send>> {
    const answer = await this.run(
      caller,
      headers,
      {
        route: createSendRoute,
        pathParams: { projectId: caller.projectId, submittalId },
        body,
        status: 202,
        allow: async (tx) => {
          this.assertMaySend(caller, await this.readable(tx, caller, submittalId));
        },
      },
      (tx) => this.sendIn(tx, caller, submittalId, body),
    );
    const [send] = await this.deps.database.withScope(caller.scope, (tx) =>
      this.sendsOf(tx, { id: answer.id }),
    );
    if (send === undefined) throw hidden();
    return { status: answer.status, headers: answer.headers, body: send };
  }

  private async sendIn(
    tx: TenantTransaction,
    caller: SendCaller,
    submittalId: string,
    body: CreateSendBody,
  ): Promise<string> {
    const { repository } = this.deps;
    const { principal, projectId } = caller;
    const found = await this.readable(tx, caller, submittalId);
    this.assertMaySend(caller, found);
    const revision = found.revisions.find((entry) => entry.revisionNo === body.revisionNo);
    if (revision === undefined) throw hidden();
    if (!ANSWERED.has(revision.state)) throw sendErrors.answerNotReturned();

    const contact = await repository.lockContact(tx, projectId, body.contactId);
    if (contact === null) {
      throw new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'There is no such contact.', {
        fieldErrors: [{ path: 'contactId', message: 'UNKNOWN' }],
      });
    }
    if (contact.state !== 'confirmed') {
      throw sendErrors.unconfirmed('Nothing is sent until a second person confirmed the contact.');
    }
    const company = await repository.subcontractorOf(tx, revision.id);
    if (
      company !== contact.subcontractorOrgId ||
      !(await repository.isRecordOnlyParty(tx, projectId, company))
    ) {
      throw sendErrors.notSubcontractorWork('This revision is not that subcontractor’s work.');
    }

    const files = await this.chosenFiles(tx, caller, found, revision.id, body.attachmentIds);
    const since = new Date(this.deps.now().getTime() - HOUR_MS);
    if ((await repository.sentSince(tx, principal.orgId, since)) >= MAX_SENDS_PER_HOUR) {
      throw tooManySends();
    }
    this.deps.moneyGuard.check('note', body.note);

    const id = randomUUID();
    const scope = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    await repository.insertSend(
      tx,
      {
        ...scope,
        id,
        submittalId,
        revisionId: revision.id,
        contactId: contact.id,
        note: body.note ?? null,
        sentBy: principal.userId,
        createdAt: this.deps.now(),
      },
      files.map(({ storageKey: _key, ...file }) => ({ ...scope, sendId: id, ...file })),
    );
    await this.deps.outbox.emit(tx, documentSendRequestedV1, {
      aggregateId: id,
      aggregateVersion: 1,
      projectId,
      actor: { type: 'user', id: principal.userId },
      payload: { send_id: id, org_id: principal.orgId },
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'submittal.sent_to_subcontractor',
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: submittalId,
      after: {
        sendId: id,
        revisionNo: body.revisionNo,
        contactId: contact.id,
        files: files.map((file) => ({ attachmentId: file.attachmentId, sha256: file.sha256 })),
      },
    });
    return id;
  }

  /** The documents of this revision the caller is told of, narrowed to the ones chosen. */
  private async chosenFiles(
    tx: TenantTransaction,
    caller: SendCaller,
    found: Submittal,
    revisionId: string,
    attachmentIds: readonly string[],
  ) {
    const now = this.deps.now();
    const { orgId } = caller.principal;
    const offered = new Map(
      [
        ...stampedFilesFor(found.reviewSheets, orgId, now).map((d) => ({
          ...d,
          kind: 'stamped' as const,
        })),
        ...reviewSheetsFor(found.reviewSheets, orgId, now).map((d) => ({
          ...d,
          kind: 'sheet' as const,
        })),
      ].flatMap((document) =>
        document.revisionId === revisionId && document.file !== null
          ? [[document.file.attachmentId, document.kind] as const]
          : [],
      ),
    );
    const chosen = [...new Set(attachmentIds)];
    const stored = await this.deps.repository.files(
      tx,
      chosen.filter((id) => offered.has(id)),
    );
    const byId = new Map(stored.map((file) => [file.attachmentId, file]));
    const files = chosen.map((id) => {
      const file = byId.get(id);
      const kind = offered.get(id);
      if (file === undefined || kind === undefined) throw sendErrors.fileNotSendable(id);
      return { ...file, kind };
    });
    if (files.reduce((total, file) => total + file.sizeBytes, 0) > MAX_ATTACHMENTS_BYTES) {
      throw sendErrors.tooLarge(files);
    }
    return files;
  }

  private async readable(tx: TenantTransaction, caller: SendCaller, submittalId: string) {
    const found = await this.deps.submittals.find(tx, caller.projectId, submittalId);
    const access = submittalAccess(caller.principal, caller.projectId);
    if (found === null || !access.mayView(found)) throw hidden();
    return found;
  }

  /** The company that sent the submittal sends the answer on, by whoever holds the right. */
  private assertMaySend({ principal, projectId }: SendCaller, record: Submittal): void {
    const permission: Permission = 'submittal:send_subcontractor';
    const resource = submittalResourceOf(principal, projectId, record);
    if (
      record.ownerOrgId !== principal.orgId ||
      decide({ principal, permission, resource }).effect !== 'allow'
    ) {
      throw new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not send this submittal on.');
    }
  }

  private sealing(): ContactAddresses {
    if (this.deps.addresses === null) throw sendErrors.notSetUp();
    return this.deps.addresses;
  }

  private async contactCommand(
    caller: SendCaller,
    headers: CommandHeaders,
    command: Command,
    work: (tx: TenantTransaction) => Promise<string>,
  ): Promise<SendAnswer<Contact>> {
    const answer = await this.run(caller, headers, command, work);
    const [row] = await this.deps.database.withScope(caller.scope, (tx) =>
      this.deps.repository.contacts(tx, caller.projectId, { id: answer.id }),
    );
    if (row === undefined) throw hidden();
    return {
      status: answer.status,
      headers: { ...answer.headers, etag: formatRowVersionEtag(row.rowVersion) },
      body: this.contactOf(row, caller),
    };
  }

  /**
   * The key keeps only the id of what was made: the answer is read again, so that no address is
   * ever stored beside the key.
   */
  private async run(
    caller: SendCaller,
    headers: CommandHeaders,
    command: Command,
    work: (tx: TenantTransaction) => Promise<string>,
  ) {
    const key = parseIdempotencyKey(headers.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { principal, scope } = caller;
    const { response, replayed } = await this.deps.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.route.path,
          pathParams: command.pathParams,
          body: command.body,
        }),
      },
      async (tx) => ({
        status: command.status,
        headers: { 'content-type': 'application/json' },
        body: { id: await work(tx) },
      }),
      command.allow,
    );
    return {
      id: (response.body as { id: string }).id,
      status: response.status,
      headers: replayed
        ? { ...response.headers, 'idempotent-replayed': 'true' }
        : { ...response.headers },
    };
  }

  private async sendsOf(
    tx: TenantTransaction,
    filter: { submittalId?: string; id?: string },
  ): Promise<Send[]> {
    const sends = await this.deps.repository.sends(tx, filter);
    const files = await this.deps.repository.filesOf(
      tx,
      sends.map((send) => send.id),
    );
    return sends.map((send) => ({
      id: send.id,
      revisionNo: send.revisionNo,
      contactId: send.contactId,
      contactName: send.contactName,
      subcontractorName: send.subcontractorName,
      note: send.note,
      files: files
        .filter((file) => file.sendId === send.id)
        .map(({ attachmentId, kind, filename, sizeBytes }) => ({
          attachmentId,
          kind,
          filename,
          sizeBytes,
        })),
      ...stateOf(send),
      sentByName: send.sentByName,
      createdAt: send.createdAt.toISOString(),
      finishedAt: send.finishedAt?.toISOString() ?? null,
    }));
  }

  private contactOf(row: ContactWithNames, caller: SendCaller): Contact {
    const { tenantId, userId } = caller.principal;
    const email =
      row.emailSealed === null || row.sealingKeyId === null || this.deps.addresses === null
        ? null
        : this.deps.addresses.open(
            { sealed: row.emailSealed, keyId: row.sealingKeyId },
            { tenantId, contactId: row.id },
          );
    return {
      id: row.id,
      subcontractorOrganisationId: row.subcontractorOrgId,
      subcontractorName: row.subcontractorName,
      name: row.name,
      email,
      state: row.state,
      addedByName: row.addedByName,
      addedByMe: row.createdBy === userId,
      confirmedByName: row.confirmedByName,
      createdAt: row.createdAt.toISOString(),
      rowVersion: row.rowVersion,
    };
  }

  private async auditContact(
    tx: TenantTransaction,
    { principal }: SendCaller,
    action: string,
    contactId: string,
    after: Record<string, string>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: CONTACT_RECORD_TYPE,
      recordId: contactId,
      after,
    });
  }
}

/** A stop before anything was sent has a code of its own, and reads as stopped, not failed. */
const SUPPRESSED = new Set<string>([
  'SEND_SENDER_INACTIVE',
  'SEND_CONTACT_RETIRED',
  'SEND_FILE_CHANGED',
]);

export function stateOf(send: {
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed';
  readonly failureCode: string | null;
}): Pick<Send, 'state' | 'failureCode'> {
  if (send.status === 'succeeded') return { state: 'sent', failureCode: null };
  const code = send.failureCode as SendFailureCode | null;
  if (send.status !== 'failed') return { state: 'waiting', failureCode: code };
  return { state: SUPPRESSED.has(code ?? '') ? 'suppressed' : 'failed', failureCode: code };
}
