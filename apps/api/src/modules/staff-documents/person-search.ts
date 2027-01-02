import { and, eq, exists, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, mayCompany } from './company-actor.js';
import { personDocuments, personRecords } from './person.schema.js';
import { documentTypes } from './staff-documents.schema.js';
import { viewableTypeIds } from './viewable-types.js';

/** The last digits of a paper number, as the screens show them. */
const NUMBER_END = /^\d{3,4}$/u;

/**
 * What a person is ordered and found by: the name of the worker or of the signed-in user behind the
 * record, without regard to case. Row security holds both reads to what the caller may see.
 */
export const sortName = (record: SQL): SQL<string> => sql<string>`lower(coalesce(
  (select w.full_name from worker w where w.id = ${record}.worker_id),
  (select u.display_name from users u where u.id = ${record}.user_id),
  ''))`;

/** Everyone after the person of this id, in the order of the list. */
export function afterPerson(personId: string): SQL {
  const record = sql`${personRecords}`;
  return sql`(${sortName(record)}, ${record}.id) > (
    select ${sortName(sql`anchor`)}, anchor.id from ${personRecords} anchor
     where anchor.id = ${personId})`;
}

/**
 * Part of the name, or the end of the number of a current or draft paper. A number is matched only
 * on the papers whose mask the caller is shown, so a search tells them nothing new.
 */
export async function matchesSearch(
  tx: TenantTransaction,
  actor: CompanyActor,
  search: string,
): Promise<SQL | undefined> {
  const byName = sql`strpos(${sortName(sql`${personRecords}`)}, lower(${search})) > 0`;
  if (!NUMBER_END.test(search) || !mayCompany(actor, 'person_document:view')) return byName;
  const types = viewableTypeIds(
    (permission) => mayCompany(actor, permission),
    await tx
      .select({ id: documentTypes.id, domain: documentTypes.domain, health: documentTypes.health })
      .from(documentTypes),
  );
  if (types.length === 0) return byName;
  return or(
    byName,
    exists(
      tx
        .select({ found: sql`1` })
        .from(personDocuments)
        .where(
          and(
            eq(personDocuments.personId, personRecords.id),
            inArray(personDocuments.documentTypeId, types),
            inArray(personDocuments.state, ['draft', 'submitted']),
            isNull(personDocuments.deletedAt),
            sql`right(${personDocuments.numberMask}, ${search.length}) = ${search}`,
          ),
        ),
    ),
  );
}
