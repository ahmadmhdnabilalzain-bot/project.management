/** Saving, listing and comparing versions. Who may see the programme may see its versions. */
import { randomUUID } from 'node:crypto';
import {
  PROGRAMME_VERSION_LIMIT,
  type ProgrammeComparison,
  type ProgrammeVersion,
  type SaveProgrammeVersion,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeCaller, ProgrammeService } from './programme.service.js';
import { compareActivities } from './version.compare.js';
import type { ProgrammeVersionRepository } from './version.repository.js';

export class ProgrammeVersionService {
  constructor(
    private readonly deps: {
      readonly programmes: ProgrammeService;
      readonly versions: ProgrammeVersionRepository;
      readonly audit: AuditWriter;
    },
  ) {}

  async save(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    input: SaveProgrammeVersion,
  ): Promise<ProgrammeVersion> {
    const { programmes, versions, audit } = this.deps;
    // Held to the commit: two savers cannot take one number, and no change lands in between.
    await programmes.holdOwned(tx, caller, projectId);
    const programme = await programmes.get(tx, caller, projectId);
    const count = await versions.count(tx, projectId);
    if (count >= PROGRAMME_VERSION_LIMIT) {
      throw new ProgrammeError('versionsFull', 'The project holds all the versions it may.');
    }
    const version = await versions.insert(
      tx,
      {
        tenantId: caller.tenantId,
        projectId,
        id: randomUUID(),
        number: count + 1,
        ownerOrgId: caller.orgId,
        name: input.name,
        dataDate: programme.dataDate,
        projectFinish: programme.projectFinish,
        savedBy: caller.userId,
      },
      programme.activities,
    );
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'programme.version_saved',
      recordType: 'programme',
      recordId: projectId,
      after: { projectId, number: version.number, activities: programme.activities.length },
    });
    return version;
  }

  async list(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<ProgrammeVersion[]> {
    const reach = await this.deps.programmes.reach(tx, caller, projectId);
    const versions = await this.deps.versions.list(tx, projectId);
    if (reach === 'whole') return versions;
    return versions.map((version) => ({ ...version, projectFinish: null }));
  }

  async compare(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    versionId: string,
  ): Promise<ProgrammeComparison> {
    const programme = await this.deps.programmes.get(tx, caller, projectId);
    const version = await this.deps.versions.find(tx, projectId, versionId);
    if (version === null) throw new ProgrammeError('notFound', 'There is no such version.');
    const saved = await this.deps.versions.activities(tx, projectId, versionId);
    return {
      version: programme.isOwnCompanyView ? { ...version, projectFinish: null } : version,
      projectFinish: programme.projectFinish,
      activities: compareActivities(saved, programme),
    };
  }
}
