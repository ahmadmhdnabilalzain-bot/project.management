/**
 * What the platform cannot decide and the employer takes on itself, with a reason (design section
 * 2.8). An attestation is never changed: it is taken back, and a new one made.
 */
import { randomUUID } from 'node:crypto';
import type {
  HandoverAttestation,
  HandoverAttestationList,
  RecordHandoverAttestation,
} from '@pm/contracts';
import { desc, eq, isNull, and } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import { attestationExists, attestationFinal, handoverNotFound } from './handover.errors.js';
import { holdCertification } from './handover.gate-lock.js';
import { ProjectCompanies } from './handover.parties.js';
import { handoverAttestation } from './persistence/schema.js';
import { worksTakenOver } from './toc/toc.repository.js';

export interface HandoverAttestationDependencies {
  readonly access: Pick<HandoverAccess, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

type Row = typeof handoverAttestation.$inferSelect;

const describe = (row: Row, companies: ProjectCompanies): HandoverAttestation => ({
  id: row.id,
  kind: row.kind as HandoverAttestation['kind'],
  reason: row.reason,
  attestedBy: companies.named(row.attestedOrgId),
  attestedAt: row.attestedAt.toISOString(),
  revokedAt: row.revokedAt?.toISOString() ?? null,
});

export class HandoverAttestationService {
  constructor(private readonly deps: HandoverAttestationDependencies) {}

  async list(tx: TenantTransaction, caller: HandoverCaller): Promise<HandoverAttestationList> {
    await this.deps.access.require(tx, caller, 'toc:view');
    const rows = await tx
      .select()
      .from(handoverAttestation)
      .orderBy(desc(handoverAttestation.attestedAt), desc(handoverAttestation.id));
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    return {
      items: rows.map((row) => describe(row, companies)),
      // After the certificate there is nothing left to attest or take back.
      mayAttest: this.deps.access.may(caller, 'toc:approve') && !(await worksTakenOver(tx)),
    };
  }

  async record(
    tx: TenantTransaction,
    caller: HandoverCaller,
    input: RecordHandoverAttestation,
  ): Promise<HandoverAttestation> {
    await this.deps.access.require(tx, caller, 'toc:approve');
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    await this.assertStillOpen(tx, caller);
    const inserted = await tx
      .insert(handoverAttestation)
      .values({
        id: randomUUID(),
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        kind: input.kind,
        reason: input.reason,
        attestedBy: caller.principal.userId,
        attestedOrgId: caller.principal.orgId,
        attestedAt: this.deps.clock.now(),
      })
      // One standing attestation of a kind: the partial unique index decides, also in a race.
      .onConflictDoNothing()
      .returning();
    const [row] = inserted;
    if (row === undefined) throw attestationExists();
    await this.note(tx, caller, 'handover_attestation.recorded', row);
    return describe(row, await ProjectCompanies.of(tx, caller.projectId));
  }

  async revoke(
    tx: TenantTransaction,
    caller: HandoverCaller,
    attestationId: string,
  ): Promise<HandoverAttestation> {
    await this.deps.access.require(tx, caller, 'toc:approve');
    await this.assertStillOpen(tx, caller);
    const [row] = await tx
      .update(handoverAttestation)
      .set({ revokedBy: caller.principal.userId, revokedAt: this.deps.clock.now() })
      .where(and(eq(handoverAttestation.id, attestationId), isNull(handoverAttestation.revokedAt)))
      .returning();
    if (row === undefined) throw handoverNotFound();
    await this.note(tx, caller, 'handover_attestation.revoked', row);
    return describe(row, await ProjectCompanies.of(tx, caller.projectId));
  }

  /**
   * A certificate rests on what was attested: after it nothing is attested or taken back, and an
   * error found later is an outstanding item beside it. Held against a certification under way.
   */
  private async assertStillOpen(tx: TenantTransaction, caller: HandoverCaller): Promise<void> {
    await holdCertification(tx, caller);
    if (await worksTakenOver(tx)) throw attestationFinal();
  }

  private note(
    tx: TenantTransaction,
    caller: HandoverCaller,
    action: string,
    row: Row,
  ): Promise<unknown> {
    const record = { type: 'handover_attestation', id: row.id };
    return noteHandover(this.deps.audit, tx, caller, action, record, { kind: row.kind });
  }
}
