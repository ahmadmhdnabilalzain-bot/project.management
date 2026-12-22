import type { ProjectStage } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { projects } from '../database/schema/projects.js';

export const PROJECT_STAGE_READER = Symbol('PROJECT_STAGE_READER');

/** The stage a project is at now, or undefined when the tenant has no such project. */
export interface ProjectStageReader {
  stageOf(tenantId: string, projectId: string): Promise<ProjectStage | undefined>;
}

export class DatabaseProjectStageReader implements ProjectStageReader {
  constructor(private readonly database: Pick<Database, 'withTenant'>) {}

  async stageOf(tenantId: string, projectId: string): Promise<ProjectStage | undefined> {
    const [project] = await this.database.withTenant(tenantId, (tx) =>
      tx
        .select({ stage: projects.stage })
        .from(projects)
        .where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId))),
    );
    return project?.stage;
  }
}
