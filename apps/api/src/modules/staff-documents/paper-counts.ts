import { EXPIRY_HORIZON_DAYS, type PersonRecordResponse } from '@pm/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, mayCompany } from './company-actor.js';
import { personDocuments } from './person.schema.js';
import { documentTypes } from './staff-documents.schema.js';
import { viewableTypeIds } from './viewable-types.js';

type Counts = NonNullable<PersonRecordResponse['papers']>;

/** Each person's current papers, of the types the caller may be told of. */
export async function paperCounts(
  tx: TenantTransaction,
  actor: CompanyActor,
  people: readonly { readonly id: string }[],
): Promise<ReadonlyMap<string, Counts>> {
  const found = new Map<string, Counts>();
  if (people.length === 0) return found;
  const types = viewableTypeIds(
    (permission) => mayCompany(actor, permission),
    await tx
      .select({ id: documentTypes.id, domain: documentTypes.domain, health: documentTypes.health })
      .from(documentTypes),
  );
  if (types.length === 0) return found;
  const rows = await tx
    .select({ personId: personDocuments.personId, expiryDate: personDocuments.expiryDate })
    .from(personDocuments)
    .where(
      and(
        inArray(
          personDocuments.personId,
          people.map((person) => person.id),
        ),
        inArray(personDocuments.documentTypeId, types),
        eq(personDocuments.state, 'submitted'),
        isNull(personDocuments.deletedAt),
      ),
    );
  const today = dubaiDateOf(new Date());
  const soon = addDays(today, EXPIRY_HORIZON_DAYS);
  for (const { personId, expiryDate } of rows) {
    const counts = found.get(personId) ?? { onFile: 0, expired: 0, expiringSoon: 0 };
    counts.onFile += 1;
    if (expiryDate !== null && expiryDate < today) counts.expired += 1;
    else if (expiryDate !== null && expiryDate <= soon) counts.expiringSoon += 1;
    found.set(personId, counts);
  }
  return found;
}
