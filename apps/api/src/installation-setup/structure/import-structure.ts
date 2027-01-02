/**
 * The structure import as the operator's command runs it: it finds the project by its code and
 * acts for the host's administrator. The rules are the project-structure module's.
 */
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import {
  importInto,
  previewStructure,
  type Project,
  sha256Of,
  StructureRefused,
  type StructureReport,
} from '../../modules/project-structure/import/import-structure.js';
import { readStructureFile } from '../../modules/project-structure/import/structure-file.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import {
  memberships,
  organisationMemberRoles,
  projects,
  users,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { hostCompany, installationTenant } from '../installation-lists.js';

export { StructureRefused };

export interface ImportStructure {
  readonly app: Database;
  readonly projectCode: string;
  /** The file's text. */
  readonly file: string;
  readonly execute: boolean;
  readonly logger: Pick<PinoLogger, 'info'>;
  readonly audit?: AuditWriter;
}

/** The person the new rows are written by: the host's longest-standing administrator. */
async function administrator(
  tx: TenantTransaction,
  hostOrgId: string,
): Promise<string | undefined> {
  const [row] = await tx
    .select({ userId: users.id })
    .from(memberships)
    .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
    .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
    .where(
      and(
        eq(memberships.organisationId, hostOrgId),
        eq(memberships.status, 'active'),
        isNull(memberships.deletedAt),
        eq(organisationMemberRoles.roleKey, 'tenant_admin'),
        isNotNull(users.identityId),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .limit(1);
  return row?.userId;
}

export async function importStructure({
  app,
  projectCode,
  file,
  execute,
  logger,
  audit = new AuditWriter(),
}: ImportStructure): Promise<StructureReport> {
  const tenantId = await installationTenant(app);
  const hostOrgId = await hostCompany(app, tenantId);
  const found = await app.withTenant(tenantId, async (tx) => {
    const [project] = await tx
      .select({ id: projects.id, code: projects.code, name: projects.name })
      .from(projects)
      .where(eq(projects.code, projectCode.toUpperCase()));
    return { project, actorUserId: await administrator(tx, hostOrgId) };
  });
  if (found.project?.code == null) throw new StructureRefused('UNKNOWN_PROJECT');
  if (found.actorUserId === undefined) throw new StructureRefused('NO_ADMINISTRATOR');
  const project: Project = {
    tenantId,
    id: found.project.id,
    code: found.project.code,
    name: found.project.name,
    actorUserId: found.actorUserId,
  };
  const read = readStructureFile(file);
  const sha256 = sha256Of(file);

  try {
    const options = { sha256, audit, isCommand: true };
    const outcome = execute
      ? await app.withScope({ tenantId, projectId: project.id }, (tx) =>
          importInto(tx, project, read, { ...options, execute }),
        )
      : await previewStructure(app, project, read, options);
    // The rows are for the screen: the command prints counts alone.
    const { entries: _entries, exampleRows: _exampleRows, ...report } = outcome;
    return report;
  } finally {
    logger.info({ tenantId, projectId: project.id, execute }, 'Structure import finished');
  }
}
