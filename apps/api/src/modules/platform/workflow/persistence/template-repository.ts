import { missingPermanentKeys } from '../domain/permanent-keys.js';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import {
  definitionHash,
  type PermissionCatalogue,
  templateInvalid,
  validateDefinition,
  type WorkflowDefinition,
} from '../domain/index.js';
import { WORKFLOW_RULES, WorkflowRuleError } from '../domain/errors.js';
import { definitionSchema } from '../domain/definition.js';
import { currentProjectId } from '../../../../platform/database/schema/current-scope.js';
import { insertRow, jsonb } from './sql.js';

export interface StoredTemplate {
  readonly templateKey: string;
  readonly version: number;
  readonly definition: WorkflowDefinition;
  /** Null for a definition the product published itself. */
  readonly publishedBy: string | null;
}

type Row = Record<string, unknown>;

/**
 * Immutable, versioned workflow definitions (ADR-0014 D1, table class TEN). `publish` validates
 * the definition (every problem listed in one TEMPLATE_INVALID), stores it as the next version of
 * its key, and never edits a published row: the table refuses UPDATE and DELETE for every role.
 * `load` re-checks the stored hash, so a definition altered behind the application's back is
 * refused instead of run.
 *
 * A version belongs to the tenant, or to one project (ADR-0014 D3). Version numbers run through
 * both, so a key and a number always name one definition. "The latest" is the project's own
 * where it has one, and the tenant's otherwise.
 */
export class TemplateRepository {
  async publish(
    tx: TenantTransaction,
    input: {
      readonly tenantId: string;
      readonly templateKey: string;
      readonly definition: unknown;
      readonly publishedBy: string | null;
      readonly catalogue?: PermissionCatalogue;
      readonly requiredSteps?: readonly string[];
      /** Set for a version only this project runs. */
      readonly scopeProjectId?: string;
    },
  ): Promise<StoredTemplate> {
    const definition = validateDefinition(input.definition, {
      ...(input.catalogue === undefined ? {} : { catalogue: input.catalogue }),
      ...(input.requiredSteps === undefined ? {} : { requiredSteps: input.requiredSteps }),
    });
    const scope = input.scopeProjectId ?? null;
    // Concurrent publishers of one key serialise on the advisory lock, so versions are gap-free.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${input.templateKey}`}, 0))`,
    );
    const earlier = await tx.execute<Row>(sql`
      select version, definition, scope_project_id from workflow_template_version
       where tenant_id = ${input.tenantId} and template_key = ${input.templateKey}
       order by version
    `);
    // Keys stay for the instances that can move to this version: the tenant's and this project's.
    // A project that has its own version never runs a tenant version published after it.
    const firstOwn = earlier.rows.find(
      (row) => scope !== null && row['scope_project_id'] === scope,
    )?.['version'];
    const followed = earlier.rows.filter(
      (row) =>
        row['scope_project_id'] === scope ||
        (row['scope_project_id'] === null &&
          (firstOwn === undefined || Number(row['version']) < Number(firstOwn))),
    );
    const issues = missingPermanentKeys(
      followed.map((row) => definitionSchema.parse(row['definition'])),
      definition,
    );
    if (issues.length > 0) {
      throw templateInvalid(issues);
    }
    const version = Number(earlier.rows.at(-1)?.['version'] ?? 0) + 1;
    await insertRow(tx, 'workflow_template_version', {
      tenant_id: input.tenantId,
      template_key: input.templateKey,
      version,
      definition: jsonb(definition),
      definition_hash: definitionHash(definition),
      published_by: input.publishedBy,
      scope_project_id: scope,
    });
    return {
      templateKey: input.templateKey,
      version,
      definition,
      publishedBy: input.publishedBy,
    };
  }

  /** True when the bound project runs a published template of this key. */
  async isPublished(tx: TenantTransaction, templateKey: string): Promise<boolean> {
    const result = await tx.execute<Row>(
      sql`select 1 from workflow_template_version
           where template_key = ${templateKey}
             and coalesce(scope_project_id = ${currentProjectId}, scope_project_id is null)
           limit 1`,
    );
    return result.rows.length > 0;
  }

  /** The given version, or the latest the bound project runs when `version` is omitted. */
  async load(
    tx: TenantTransaction,
    templateKey: string,
    version?: number,
  ): Promise<StoredTemplate> {
    const result = await tx.execute<Row>(
      version === undefined
        ? sql`select version, definition, definition_hash, published_by from workflow_template_version
               where template_key = ${templateKey}
                 and coalesce(scope_project_id = ${currentProjectId}, scope_project_id is null)
               order by (scope_project_id is null), version desc limit 1`
        : sql`select version, definition, definition_hash, published_by from workflow_template_version
               where template_key = ${templateKey} and version = ${version}`,
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow template was not found.', {
        templateKey,
      });
    }
    const definition = definitionSchema.parse(row['definition']);
    if (definitionHash(definition) !== row['definition_hash']) {
      throw new Error(
        `Workflow template ${templateKey} v${String(row['version'])} does not match its stored hash.`,
      );
    }
    const publishedBy = row['published_by'] as string | null;
    return { templateKey, version: Number(row['version']), definition, publishedBy };
  }
}
