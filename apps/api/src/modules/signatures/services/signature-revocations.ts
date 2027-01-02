import { type RevocationReason, type SignatureRevocation, signatureRevokedV1 } from '@pm/contracts';
import { decide, type ResourceContext } from '@pm/policy';
import { type SealKeyPort, sha256Hex } from '@pm/signature-core';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { ParticipationRepository } from '../../auth-session/index.js';
import { revocationBytes, revocationMessage } from '../domain/revocation-evidence.js';
import { nextRevocationStep, type RevocationStep } from '../domain/revocation-rules.js';
import { readsStatedStep } from '../domain/stated-step.js';
import type { EvidenceTables } from '../evidence-tables.js';
import { FRESHNESS_SECONDS } from '../domain/commit-checks.js';
import type { StepUpPort } from '../ports.js';
import { DEFAULT_SIGNING_ACR } from './decision-signing.js';
import { databaseNow } from '../signature-commit.repository.js';
import { NoActiveSealKeyError, type SignatureKeys } from '../signature-keys.js';
import * as revocations from '../signature-revocation.repository.js';
import { loadStoredSignature } from '../signature-verify.repository.js';
import { SignatureRefusedError } from '../signature.errors.js';
import { stillAllowed } from './revocation-requesters.js';
import type { CheckCaller } from './signature-checks.js';
import type { SignableRecords } from './signable-records.js';

const REQUESTED = 'signature.revocation_requested';
const REVOKED = 'signature.revoked';

export interface SignatureRevocationsDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly records: SignableRecords;
  readonly participations: Pick<ParticipationRepository, 'loadParticipation'>;
  readonly sealKeys: Pick<SignatureKeys, 'lockActive'>;
  readonly sealer: SealKeyPort;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  /** Taking a signature back asks for the sign-in that giving one asks for. */
  readonly stepUp: StepUpPort;
}

/** A signature the caller may revoke as far as the record goes. Whose it is comes after. */
interface Revocable {
  readonly tables: EvidenceTables;
  readonly approvals: 1 | 2;
  /** Whom the record is, for the decision on another person's right. */
  readonly resource: ResourceContext;
  readonly event: {
    readonly id: string;
    readonly tenantId: string;
    readonly projectId: string;
    readonly recordType: string;
    readonly recordId: string;
    readonly signerUserId: string;
    readonly signerOrganisationId: string;
    readonly evidenceSha256: string;
  };
}

type Revoke = Extract<RevocationStep, { kind: 'revoke' }>;

/**
 * Taking a signature back (design 6). The record's module says who reads it, the policy who holds
 * `signature:revoke` on it, and `nextRevocationStep` whose signature they may take back. What the
 * revocation means for the record is the module's: it hears of it by `signature.revoked`.
 */
export class SignatureRevocations {
  constructor(private readonly dependencies: SignatureRevocationsDependencies) {}

  /** `request` carries the session whose second factor is asked for, once the caller may revoke. */
  revoke(
    caller: CheckCaller,
    signatureId: string,
    reasonCode: RevocationReason,
    request: PrincipalRequest,
  ): Promise<SignatureRevocation> {
    return this.dependencies.database.withScope(caller.scope, async (tx) => {
      await revocations.lockRevocationOf(tx, signatureId);
      const signature = await this.open(tx, caller, signatureId);
      const { tables, event, approvals } = signature;
      const step = nextRevocationStep({
        signer: { userId: event.signerUserId, organisationId: event.signerOrganisationId },
        caller: { userId: caller.principal.userId, organisationId: caller.principal.orgId },
        revoked: (await revocations.findRevocation(tx, tables, event)) !== undefined,
        approvals,
        askedBy: await this.requesters(tx, signature, reasonCode),
      });
      const answer = { signatureId, reasonCode };
      if (step.kind === 'refused') {
        if (step.refusal !== 'alreadyRevoked') throw forbidden();
        throw new SignatureRefusedError('alreadyRevoked', 'This signature is revoked already.');
      }
      await this.dependencies.stepUp.require(request, {
        minAcr: DEFAULT_SIGNING_ACR,
        maxAgeSeconds: FRESHNESS_SECONDS,
      });
      if (step.kind === 'revoke') {
        const revokedAt = await this.seal(tx, caller, signature, step, reasonCode);
        return { ...answer, status: 'revoked' as const, revokedAt };
      }
      if (step.kind === 'request') await this.request(tx, caller, signature, reasonCode);
      return { ...answer, status: 'awaiting_second_person' as const, revokedAt: null };
    });
  }

  /** 404 for a signature the caller may not know of, 403 for one they may not revoke. */
  private async open(
    tx: TenantTransaction,
    { principal, projectId }: CheckCaller,
    signatureId: string,
  ): Promise<Revocable> {
    const stored = await loadStoredSignature(tx, signatureId);
    if (stored?.event.projectId !== projectId) throw notFound();
    const { recordType, recordId, statement } = stored.event;
    const port = this.dependencies.records.find(recordType);
    const reading = await port?.reading?.read(tx, { principal, projectId, recordId });
    if (port === undefined || reading === undefined) throw notFound();
    if (!readsStatedStep(reading.steps, statement)) throw notFound();
    const decision = decide({
      principal,
      permission: 'signature:revoke',
      resource: reading.resource,
    });
    if (decision.effect === 'deny') {
      if (decision.visibility === 'hidden') throw notFound();
      throw forbidden();
    }
    const tables = await revocations.tablesOfSignature(tx, signatureId);
    if (tables === undefined) throw notFound();
    const { resource } = reading;
    return { tables, approvals: port.revocationApprovals, resource, event: stored.event };
  }

  /** Those who asked for this reason and may still revoke this signature. */
  private async requesters(
    tx: TenantTransaction,
    { tables, event, resource }: Revocable,
    reasonCode: RevocationReason,
  ): Promise<string[]> {
    const { id: signatureId, tenantId, projectId, signerOrganisationId } = event;
    const asked = await revocations.requestersOf(tx, tables, { signatureId, reasonCode });
    const check = { tenantId, projectId, organisationId: signerOrganisationId, resource };
    return stillAllowed(tx, this.dependencies.participations, check, asked);
  }

  private async request(
    tx: TenantTransaction,
    { principal }: CheckCaller,
    { tables, event }: Revocable,
    reasonCode: RevocationReason,
  ): Promise<void> {
    const { tenantId, projectId, recordType, recordId, id: signatureEventId } = event;
    await revocations.insertRequest(tx, tables, {
      tenantId,
      projectId,
      recordType,
      recordId,
      signatureEventId,
      reasonCode,
      requestedBy: principal.userId,
      requestedByOrganisationId: principal.orgId,
    });
    await this.note(tx, principal.userId, REQUESTED, event, { reasonCode });
  }

  private async seal(
    tx: TenantTransaction,
    { principal }: CheckCaller,
    { tables, event }: Revocable,
    { revokedBy, secondApproverId }: Revoke,
    reasonCode: RevocationReason,
  ): Promise<string> {
    const { tenantId, projectId, recordType, recordId, id: signatureId } = event;
    const facts = {
      tenantId,
      projectId,
      recordType,
      recordId,
      signatureEventId: signatureId,
      signatureEvidenceSha256: event.evidenceSha256,
      reasonCode,
      revokedBy,
      revokedByOrganisationId: principal.orgId,
      secondApproverId,
      revokedAt: (await databaseNow(tx)).toISOString(),
    };
    const statement = Buffer.from(revocationBytes(facts));
    const sealKid = await this.activeKid(tx);
    const sealSignature = Buffer.from(
      await this.dependencies.sealer.sign(sealKid, revocationMessage(statement)),
    );
    const evidenceSha256 = sha256Hex(statement);
    const id = await revocations.insertRevocation(tx, tables, {
      facts,
      statement,
      evidenceSha256,
      sealSignature,
      sealKid,
    });
    await this.dependencies.outbox.emit(tx, signatureRevokedV1, {
      aggregateId: id,
      aggregateVersion: 1,
      projectId,
      actor: { type: 'user', id: principal.userId },
      payload: {
        signature_id: signatureId,
        record_type: recordType,
        record_id: recordId,
        reason_code: reasonCode,
        revoked_by: revokedBy,
      },
    });
    await this.note(tx, principal.userId, REVOKED, event, {
      reasonCode,
      revokedBy,
      secondApproverId,
      evidenceSha256,
    });
    return facts.revokedAt;
  }

  private note(
    tx: TenantTransaction,
    userId: string,
    action: string,
    { id, recordType, recordId }: Revocable['event'],
    after: Record<string, unknown>,
  ): Promise<unknown> {
    return this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action,
      recordType,
      recordId,
      after: { signatureId: id, ...after },
    });
  }

  private async activeKid(tx: TenantTransaction): Promise<string> {
    try {
      return (await this.dependencies.sealKeys.lockActive(tx)).kid;
    } catch (error) {
      if (!(error instanceof NoActiveSealKeyError)) throw error;
      throw new SignatureRefusedError('keyUnavailable', 'There is no key to seal with.', {
        cause: error,
      });
    }
  }
}
