import { and, eq } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { formDefinition } from '../persistence/schema/form-templates.schema.js';
import type { DefinitionRow } from '../form-template.repository.js';

/** The reads and writes only seeding needs; everything else goes through the module's repository. */
export class SystemFormRepository {
  /** Whether the organisation carries the operator's host mark (RULINGS 15). */
  async isHost(tx: TenantTransaction, organisationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.id, organisationId), eq(organisations.tenantOwned, true)));
    return rows.length === 1;
  }

  async findDefinitionByKey(
    tx: TenantTransaction,
    key: string,
  ): Promise<DefinitionRow | undefined> {
    const [row] = await tx.select().from(formDefinition).where(eq(formDefinition.key, key));
    return row;
  }

  /** A shipped definition: nobody wrote it, and it belongs to the host. */
  async insertDefinition(
    tx: TenantTransaction,
    input: {
      readonly tenantId: string;
      readonly ownerOrgId: string;
      readonly key: string;
      readonly kind: string;
    },
  ): Promise<DefinitionRow> {
    const [row] = await tx
      .insert(formDefinition)
      .values({ ...input, origin: 'system', ownerIsHost: true })
      .returning();
    if (row === undefined) throw new Error('A shipped form definition was not returned');
    return row;
  }
}
