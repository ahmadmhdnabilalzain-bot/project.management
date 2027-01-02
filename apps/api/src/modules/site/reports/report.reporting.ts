import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SiteSettings, SiteSettingsRepository } from '../site-settings.repository.js';

/** The required reporters of the settings, or the main contractors when none is named. */
export async function reportingCompanies(
  tx: TenantTransaction,
  settings: SiteSettingsRepository,
  projectId: string,
  { requiredReporterOrgIds }: Pick<SiteSettings, 'requiredReporterOrgIds'>,
): Promise<readonly string[]> {
  const listed = await settings.eligibleReporters(tx, projectId, requiredReporterOrgIds);
  return listed.length > 0 ? listed : settings.mainContractors(tx, projectId);
}
