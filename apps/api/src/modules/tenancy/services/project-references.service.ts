/** The official references of a project (M04-9a). The caller has been judged on the register. */
import { Inject, Injectable } from '@nestjs/common';
import { PROBLEM_CODES, type ProjectReferences, type SetProjectReferences } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { projects } from '../../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { PeopleActor } from './company-access.js';
import { TenancyNotFoundError } from '../domain/tenancy.errors.js';

const COLUMNS = {
  plotNumber: projects.plotNumber,
  area: projects.area,
  permitReference: projects.permitReference,
  registrationReference: projects.registrationReference,
  rowVersion: projects.referencesVersion,
};

@Injectable()
export class ProjectReferencesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(ProjectReferencesService.name) private readonly logger: PinoLogger,
  ) {}

  /** The caller has already been shown to see the project. */
  read(actor: PeopleActor, projectId: string): Promise<ProjectReferences> {
    return this.database.withTenant(actor.tenantId, (tx) => this.held(tx, projectId));
  }

  /** `version` is the one the caller read; a newer one refuses the write. */
  write(
    actor: PeopleActor,
    projectId: string,
    version: number,
    input: SetProjectReferences,
  ): Promise<ProjectReferences> {
    if (!actor.isHostAdmin) {
      throw new DomainError(
        PROBLEM_CODES.forbidden,
        403,
        "Only the host's administrator sets a project up.",
      );
    }
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const [written] = await tx
        .update(projects)
        .set({ ...input, referencesVersion: version + 1 })
        .where(and(eq(projects.id, projectId), eq(projects.referencesVersion, version)))
        .returning(COLUMNS);
      if (written === undefined) {
        throw new StaleVersionError(version, (await this.held(tx, projectId)).rowVersion);
      }
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'project.references_changed',
        recordType: 'project',
        recordId: projectId,
        after: { ...input },
      });
      this.logger.info(
        { tenantId: actor.tenantId, actorUserId: actor.userId, recordId: projectId },
        'Project references changed',
      );
      return written;
    });
  }

  private async held(tx: TenantTransaction, projectId: string): Promise<ProjectReferences> {
    const [row] = await tx.select(COLUMNS).from(projects).where(eq(projects.id, projectId));
    if (row === undefined) throw new TenancyNotFoundError('Project');
    return row;
  }
}
