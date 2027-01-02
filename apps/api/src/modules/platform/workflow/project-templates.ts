import { decide, PERMISSIONS, type Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { forbidden } from '../../../platform/authz/authz-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { WorkflowUsageError } from './domain/errors.js';
import type { StoredTemplate, TemplateRepository } from './persistence/template-repository.js';
import { boundSetting } from './service-support.js';
import type { WorkflowRegistry } from './workflow-registry.js';

const PERMISSION = 'workflow_template:publish';
const known: ReadonlySet<string> = new Set(PERMISSIONS);

export interface ProjectTemplateCommand {
  readonly principal: Principal;
  readonly templateKey: string;
  /** Built by the module from its own settings; validated here like any template. */
  readonly definition: unknown;
}

export interface ProjectTemplateDependencies {
  readonly registry: Pick<WorkflowRegistry, 'templateContract'>;
  readonly templates: Pick<TemplateRepository, 'publish'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * Publishes a version of a workflow template for the bound project (ADR-0014 D1, ER-5). A record
 * module calls it from its own settings; modules never write engine tables. Cycles in flight stay
 * on their version, and the next submission in this project runs the new one.
 */
export class ProjectTemplates {
  constructor(private readonly dependencies: ProjectTemplateDependencies) {}

  /** Refuses a person who may not publish for the bound project; names the tenant and project. */
  async assertMayPublish(
    tx: TenantTransaction,
    principal: Principal,
  ): Promise<{ readonly tenantId: string; readonly projectId: string }> {
    const tenantId = await boundSetting(tx, 'app.tenant_id');
    const projectId = await boundSetting(tx, 'app.project_id');
    const resource = { tenantId, projectId, confidential: false };
    // Every contractor's project manager holds the permission, and a template binds every company
    // of the project: of the companies on it, only the main contractor and the host publish one.
    const allowed = decide({ principal, permission: PERMISSION, resource }).effect === 'allow';
    const speaksForProject =
      principal.partyTypeId === 'main_contractor' || principal.hostTenant === true;
    if (!allowed || !speaksForProject) {
      this.dependencies.logger.info(
        { principalId: principal.userId, permission: PERMISSION, projectId },
        'Publishing a project template was refused',
      );
      throw forbidden();
    }
    return { tenantId, projectId };
  }

  async publishProjectTemplate(
    tx: TenantTransaction,
    command: ProjectTemplateCommand,
  ): Promise<StoredTemplate> {
    const { registry, templates, audit, logger } = this.dependencies;
    const { principal, templateKey } = command;
    const contract = registry.templateContract(templateKey);
    if (contract === undefined) {
      throw new WorkflowUsageError(`No module lets a project change "${templateKey}".`);
    }
    const { tenantId, projectId } = await this.assertMayPublish(tx, principal);
    const stored = await templates.publish(tx, {
      tenantId,
      templateKey,
      definition: command.definition,
      publishedBy: principal.userId,
      scopeProjectId: projectId,
      catalogue: known,
      requiredSteps: contract.requiredSteps,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'workflow.template_published',
      recordType: 'project',
      recordId: projectId,
      after: { templateKey, version: stored.version },
    });
    logger.info(
      { projectId, templateKey, version: stored.version },
      'Project workflow template published',
    );
    return stored;
  }
}
