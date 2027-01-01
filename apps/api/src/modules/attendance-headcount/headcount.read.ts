import type { Database } from '../../platform/database/database.js';
import {
  type PresenceReader,
  type PresenceReads,
  type PublishedCounts,
  readPublishedPresence,
} from '../attendance-presence/index.js';
import { readDeployedHeadcount } from '../roster/index.js';
import type { Headcount } from './headcount.contract.js';

const HIDDEN: PublishedCounts = { onSiteNow: null, presentToday: null };

const sumOfPublished = (values: readonly (number | null)[]): number | null => {
  const shown = values.filter((value) => value !== null);
  return shown.length === 0 ? null : shown.reduce((sum, value) => sum + value, 0);
};

/** Deployment from the roster, presence from the events, and the caller's own live counts. */
export async function readHeadcount(
  database: Database,
  presence: PresenceReads,
  reader: PresenceReader,
  projectId: string,
): Promise<Headcount> {
  const [deployed, published, own] = await Promise.all([
    readDeployedHeadcount(database, reader.tenantId, projectId),
    readPublishedPresence(database, reader.tenantId, projectId),
    presence.ownCounts(reader, projectId),
  ]);
  const companies = deployed.companies.map((company) => ({
    ...company,
    ...(published.companies.get(company.organisationId) ?? HIDDEN),
  }));
  const others =
    deployed.others === null ? null : { ...deployed.others, ...(published.others ?? HIDDEN) };
  const lines = others === null ? companies : [...companies, others];
  return {
    ...deployed,
    companies,
    others,
    total: {
      ...deployed.total,
      onSiteNow: sumOfPublished(lines.map((line) => line.onSiteNow)),
      presentToday: sumOfPublished(lines.map((line) => line.presentToday)),
    },
    asOf: published.asOf.toISOString(),
    presenceIncomplete:
      deployed.incomplete ||
      lines.some((line) => line.onSiteNow === null || line.presentToday === null),
    own,
  };
}
