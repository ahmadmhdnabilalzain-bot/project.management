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

/** What every party may see: nothing in it depends on who asks. */
export type PublishedHeadcount = Omit<Headcount, 'own'>;

/** Deployment from the roster and presence from the events, small numbers left out. */
export async function readPublishedHeadcount(
  database: Pick<Database, 'withScope'>,
  tenantId: string,
  projectId: string,
): Promise<PublishedHeadcount> {
  const [deployed, published] = await Promise.all([
    readDeployedHeadcount(database, tenantId, projectId),
    readPublishedPresence(database, tenantId, projectId),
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
  };
}

/** The published counts, and the caller's own live ones. */
export async function readHeadcount(
  database: Database,
  presence: PresenceReads,
  reader: PresenceReader,
  projectId: string,
): Promise<Headcount> {
  const [published, own] = await Promise.all([
    readPublishedHeadcount(database, reader.tenantId, projectId),
    presence.ownCounts(reader, projectId),
  ]);
  return { ...published, own };
}
