import { eq, sql } from 'drizzle-orm';
import type { CodeBasisEntryInput } from '@pm/contracts';
import { projectCodeBasis, projects } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface CodeBasisRow {
  readonly entries: CodeBasisEntryInput[];
  readonly rowVersion: number;
}

const columns = { entries: projectCodeBasis.entries, rowVersion: projectCodeBasis.rowVersion };

/** Data access for a project's code basis. Every method runs inside a project-scoped transaction. */
export class CodeBasisRepository {
  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async find(tx: TenantTransaction, projectId: string): Promise<CodeBasisRow | undefined> {
    const [row] = await tx
      .select(columns)
      .from(projectCodeBasis)
      .where(eq(projectCodeBasis.projectId, projectId));
    return row;
  }

  /** Creates the empty row if there is none, then locks it for this transaction. */
  async lock(tx: TenantTransaction, tenantId: string, projectId: string): Promise<CodeBasisRow> {
    await tx.insert(projectCodeBasis).values({ tenantId, projectId }).onConflictDoNothing();
    const [row] = await tx
      .select(columns)
      .from(projectCodeBasis)
      .where(eq(projectCodeBasis.projectId, projectId))
      .for('update');
    if (!row) throw new Error('The code basis row was not visible after creating it.');
    return row;
  }

  async replace(
    tx: TenantTransaction,
    projectId: string,
    entries: CodeBasisEntryInput[],
    userId: string,
  ): Promise<CodeBasisRow> {
    const [row] = await tx
      .update(projectCodeBasis)
      .set({
        entries,
        updatedBy: userId,
        updatedAt: sql`now()`,
      })
      .where(eq(projectCodeBasis.projectId, projectId))
      .returning(columns);
    if (!row) throw new Error('Replacing the code basis changed no row.');
    return row;
  }
}
