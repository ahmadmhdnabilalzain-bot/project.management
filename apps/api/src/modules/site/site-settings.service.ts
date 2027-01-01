import type { UpdateSiteSettingsRequest } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type {
  SiteSettings,
  SiteSettingsRepository,
  SiteSettingsValues,
} from './site-settings.repository.js';
import {
  ProjectNotFoundError,
  ProjectWideForbiddenError,
  ReporterListForbiddenError,
  ReporterOrganisationInvalidError,
  SiteSettingsInvalidError,
} from './site.errors.js';
import {
  assertMayWrite,
  assertTakesPart,
  hasSeveralMainContractors,
  maySetProjectWide,
} from './site-access.js';

export interface SiteCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for. */
  readonly orgId: string;
  /** The caller's organisation is the company that owns the installation. */
  readonly hostTenant?: boolean;
}

/** The rules that span two settings, checked on the result of a change. */
function assertConsistent(settings: SiteSettingsValues): void {
  if (settings.overdueAlertTime < settings.submitDueTime) {
    throw new SiteSettingsInvalidError('The overdue alert cannot be before the submission time.');
  }
  const { reviewWorkingDays, countersignWorkingDays, lockWorkingDays } = settings;
  if (countersignWorkingDays < reviewWorkingDays || lockWorkingDays < countersignWorkingDays) {
    throw new SiteSettingsInvalidError(
      'Counter-signing cannot be due before review, nor locking before counter-signing.',
    );
  }
}

/** The settings as one company sees them: with whether it may change them, and why not. */
export type SiteSettingsView = SiteSettings & {
  readonly mayChange: boolean;
  readonly severalMainContractors: boolean;
};

export class SiteSettingsService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: SiteSettingsRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async get(caller: SiteCaller, projectId: string): Promise<SiteSettingsView> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const participation = await assertTakesPart(tx, projectId, caller.orgId);
      const severalMainContractors = await hasSeveralMainContractors(tx, projectId);
      const mayChange = maySetProjectWide(participation, {
        isHost: caller.hostTenant === true,
        severalMainContractors,
      });
      return {
        ...(await this.repository.find(tx, projectId)),
        mayChange,
        severalMainContractors,
      };
    });
  }

  async companies(caller: SiteCaller, projectId: string) {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      return this.repository.companies(tx, projectId);
    });
  }

  async update(
    caller: SiteCaller,
    projectId: string,
    expectedRowVersion: number,
    patch: UpdateSiteSettingsRequest,
  ): Promise<SiteSettingsView> {
    const updated = await this.database.withScope(
      { tenantId: caller.tenantId, projectId },
      async (tx) => {
        await this.assertProject(tx, projectId);
        const participation = await assertMayWrite(tx, projectId, caller.orgId);
        const isHost = caller.hostTenant === true;
        const severalMainContractors = await hasSeveralMainContractors(tx, projectId, {
          hold: true,
        });
        if (!maySetProjectWide(participation, { isHost, severalMainContractors })) {
          throw new ProjectWideForbiddenError();
        }
        const { mainContractor, clientSide } = participation;
        // The reporter list decides who may record the site's facts: not every party's to set.
        const maySetReporters = mainContractor || clientSide || isHost;
        if (patch.requiredReporterOrgIds !== undefined && !maySetReporters) {
          throw new ReporterListForbiddenError();
        }
        const before = await this.repository.lock(tx, caller.tenantId, projectId);
        assertRowVersionMatches(expectedRowVersion, before.rowVersion);
        const { projectId: _project, rowVersion: _version, timeZone: _zone, ...current } = before;
        // The request schema has no `undefined` values: an absent setting is an absent key.
        const next = { ...current, ...patch } as SiteSettingsValues;
        assertConsistent(next);
        // Only a list being set is checked: a reporter who left must not block other changes.
        await this.assertReporters(tx, projectId, patch.requiredReporterOrgIds ?? []);
        const after = await this.repository.update(tx, projectId, next, caller.userId);
        await this.audit.record(tx, {
          actorType: 'user',
          actorId: caller.userId,
          action: 'site_settings.update',
          recordType: 'site_project_settings',
          recordId: projectId,
          before,
          after,
        });
        return { ...after, mayChange: true, severalMainContractors };
      },
    );
    this.logger.info({ projectId, changed: Object.keys(patch) }, 'Site settings changed');
    return updated;
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.repository.projectExists(tx, projectId))) {
      throw new ProjectNotFoundError();
    }
  }

  private async assertReporters(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
  ): Promise<void> {
    const wanted = new Set(organisationIds);
    const eligible = await this.repository.eligibleReporters(tx, projectId, [...wanted]);
    if (eligible.length !== wanted.size) {
      throw new ReporterOrganisationInvalidError();
    }
  }
}
