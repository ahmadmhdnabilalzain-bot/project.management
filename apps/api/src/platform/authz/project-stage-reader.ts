import type { ProjectStage } from '@pm/policy';
import { and, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { Database } from '../database/database.js';
import { projectEarlyWorks } from '../database/schema/project-early-works.js';
import { projects } from '../database/schema/projects.js';
import type { RequestScope } from '../database/scope-transaction.js';

export const PROJECT_STAGE_READER = Symbol('PROJECT_STAGE_READER');

export interface ProjectStageState {
  readonly stage: ProjectStage;
  /** Enabling works have started (tender design section 2.3). */
  readonly earlyWorks: boolean;
}

/**
 * The scope the read runs in: the early-works mark is a project record. No party setting: neither
 * table is limited to one organisation.
 */
export type StageScope = Required<Pick<RequestScope, 'tenantId' | 'projectId'>>;

/** Where a project is now, or undefined when the tenant has no such project. */
export interface ProjectStageReader {
  stateOf(scope: StageScope): Promise<ProjectStageState | undefined>;
}

/** `tx` is scoped to the project. */
export async function readProjectStage(
  tx: TenantTransaction,
  scope: StageScope,
): Promise<ProjectStageState | undefined> {
  const [project] = await tx
    .select({
      stage: projects.stage,
      earlyWorks: sql<boolean>`exists (select 1 from ${projectEarlyWorks}
        where ${projectEarlyWorks.tenantId} = ${projects.tenantId}
          and ${projectEarlyWorks.projectId} = ${projects.id})`,
    })
    .from(projects)
    .where(and(eq(projects.tenantId, scope.tenantId), eq(projects.id, scope.projectId)));
  return project;
}

export class DatabaseProjectStageReader implements ProjectStageReader {
  constructor(private readonly database: Pick<Database, 'withScope'>) {}

  async stateOf(scope: StageScope): Promise<ProjectStageState | undefined> {
    return this.database.withScope(scope, (tx) => readProjectStage(tx, scope));
  }
}
