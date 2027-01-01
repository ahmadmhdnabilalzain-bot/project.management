import type { EmergencyExternalBody, EmergencyPlanView } from '@pm/contracts';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EmergencyViewer } from './emergency.access.js';
import { phoneHash, record } from './emergency.audit.js';
import { emergencyNotFound, externalInUse } from './emergency.errors.js';
import type { ExternalRow } from './emergency.repository.js';
import { EmergencyWrites } from './emergency.writes.js';

/** The outside services a call list points at: a hospital, a utility line, a public number. */
export class EmergencyExternalService extends EmergencyWrites {
  async createExternal(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    input: EmergencyExternalBody,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    this.assertWords(input);
    const [row] = await this.deps.repository.insertExternals(tx, [
      { ...this.ownership(viewer), ...input },
    ]);
    if (row === undefined) throw new Error('The outside service was not written.');
    await this.markChanged(tx, viewer, plan);
    await this.auditExternal(tx, viewer, row.id, 'created', phoneHash(row.phone));
    return this.tree(tx, viewer, standing);
  }

  async updateExternal(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    contactId: string,
    expectedRowVersion: number,
    input: EmergencyExternalBody,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const row = await this.external(tx, viewer, contactId);
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    this.assertWords(input);
    await this.deps.repository.changeExternal(tx, row, { ...input, ...this.stamp(viewer) });
    await this.markChanged(tx, viewer, plan);
    await this.auditExternal(tx, viewer, row.id, 'changed', phoneHash(input.phone));
    return this.tree(tx, viewer, standing);
  }

  async retireExternal(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    contactId: string,
    reason: string,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const row = await this.external(tx, viewer, contactId);
    this.deps.moneyGuard.checkAll({ reason });
    const entries = await this.deps.repository.entries(tx, viewer.projectId);
    if (entries.some(({ externalId }) => externalId === row.id)) throw externalInUse();
    await this.deps.repository.changeExternal(tx, row, {
      status: 'retired',
      retiredReason: reason,
      ...this.stamp(viewer),
    });
    await this.markChanged(tx, viewer, plan);
    await this.auditExternal(tx, viewer, row.id, 'retired', null);
    return this.tree(tx, viewer, standing);
  }

  private async external(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    id: string,
  ): Promise<ExternalRow> {
    const rows = await this.deps.repository.externals(tx, viewer.projectId);
    const row = rows.find((one) => one.id === id);
    if (row === undefined) throw emergencyNotFound();
    return row;
  }

  private async auditExternal(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    id: string,
    change: string,
    phoneSha256: string | null,
  ): Promise<void> {
    const { audit, logger } = this.deps;
    await record(
      audit,
      tx,
      viewer,
      'emergency.external_changed',
      'emergency_external_contact',
      id,
      {
        change,
        phoneSha256,
      },
    );
    logger.info({ projectId: viewer.projectId, contactId: id, change }, 'Emergency service saved');
  }
}
