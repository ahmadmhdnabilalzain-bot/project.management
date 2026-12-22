import { eq } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import { projects } from '../../platform/database/schema/index.js';
import type { ListDefinitionsQuery } from './form-definition.contract.js';
import { formNotFound } from './form-template.errors.js';
import { toProjectForm, toVersion } from './form-template.mapper.js';
import type { Actor, FormTemplateRepository } from './form-template.repository.js';
import type { FormVersionResponse } from './form-version.contract.js';
import type { ProjectFormListResponse } from './project-form.contract.js';

/**
 * Which version of each form a project uses: its newest published override, otherwise the newest
 * published tenant version (design forms-builder §2.3). A submission pins that version.
 */
export class ProjectFormService {
  constructor(
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly repository: FormTemplateRepository,
  ) {}

  get(actor: Actor, projectId: string, versionId: string): Promise<FormVersionResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const version = await this.repository.findIssuedVersion(tx, projectId, actor, versionId);
      if (version === undefined) throw formNotFound();
      return toVersion(version);
    });
  }

  list(
    actor: Actor,
    projectId: string,
    query: ListDefinitionsQuery,
  ): Promise<ProjectFormListResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (project === undefined) throw formNotFound();
      const rows = await this.repository.resolveForProject(tx, projectId, actor, {
        limit: query.limit + 1,
        after: query.cursor,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: page.map(toProjectForm),
        nextCursor: rows.length > query.limit ? (page.at(-1)?.key ?? null) : null,
      };
    });
  }
}
