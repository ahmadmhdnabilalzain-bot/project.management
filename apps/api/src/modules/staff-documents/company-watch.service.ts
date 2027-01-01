import { Inject, Injectable } from '@nestjs/common';
import {
  type ExpiryItem,
  type ExpiryWatch,
  type ExpiryWatchQuery,
  type HeldCompanies,
} from '@pm/contracts';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, companyScope, mayCompany } from './company-actor.js';
import { companyDocuments } from './company-document.schema.js';
import { companyExpiryDate } from './company-expiry-date.js';
import { decodeCursor, encodeCursor } from './cursor.js';
import { personNames } from './person-names.js';
import { personDocuments, personRecords } from './person.schema.js';
import { documentTypes } from './staff-documents.schema.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { viewableTypeIds } from './viewable-types.js';

const position = z.tuple([z.iso.date(), z.uuid()]);
type Position = z.infer<typeof position>;

/** Reads across a company's own papers. Row security keeps every one to what the company holds. */
@Injectable()
export class CompanyWatchService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async expiring(actor: CompanyActor, query: ExpiryWatchQuery): Promise<ExpiryWatch> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, position);
    const until = addDays(dubaiDateOf(new Date()), query.withinDays);
    return this.database.withScope(companyScope(actor), async (tx) => {
      const found = [
        ...(await this.personItems(tx, actor, until, after, query.limit + 1)),
        ...(await this.companyItems(tx, actor, until, after, query.limit + 1)),
      ].sort(
        (a, b) =>
          a.expiryDate.localeCompare(b.expiryDate) || a.documentId.localeCompare(b.documentId),
      );
      const data = found.slice(0, query.limit);
      const last = data.at(-1);
      const nextCursor =
        found.length > query.limit && last !== undefined
          ? encodeCursor([last.expiryDate, last.documentId])
          : null;
      return { data, page: { limit: query.limit, nextCursor } };
    });
  }

  /**
   * The caller's company, the record-only ones a main contractor holds papers for, and any other
   * company its own records still name, so that a company that left a project keeps its name.
   */
  async held(actor: CompanyActor): Promise<HeldCompanies> {
    return this.database.withScope(companyScope(actor), async (tx) => {
      // The holder rule of the database (`company_document_rules`), read instead of enforced.
      // The two record tables are read in the caller's scope: row security keeps them to its own.
      const { rows } = await tx.execute(sql`
        with named as (
          select employer_org_id as id from person_record
           union
          select company_org_id from company_document where deleted_at is null
        )
        select o.id, o.legal_name_en as name, o.legal_name_ar as name_ar,
               held.current, o.licence_expiry::text as licence_expiry
          from organisations o
         cross join lateral (select o.id = ${actor.orgId}
            or (exists (
                  select 1 from participants holder
                    join participants company on company.tenant_id = holder.tenant_id
                     and company.project_id = holder.project_id
                   where holder.organisation_id = ${actor.orgId}
                     and holder.party_type = 'main_contractor'
                     and holder.status <> 'removed' and holder.deleted_at is null
                     and company.organisation_id = o.id
                     and company.status <> 'removed' and company.deleted_at is null)
                and not exists (
                  select 1 from participants p
                   where p.organisation_id = o.id and p.access_mode <> 'record_only'
                     and p.status <> 'removed' and p.deleted_at is null)) as current) held
         where held.current or o.id in (select id from named)
         order by (o.id = ${actor.orgId}) desc, o.legal_name_en, o.id`);
      const found = rows as {
        id: string;
        name: string;
        name_ar: string | null;
        current: boolean;
        licence_expiry: string | null;
      }[];
      return {
        data: found.map((row) => ({
          organisationId: row.id,
          name: row.name,
          nameAr: row.name_ar,
          own: row.id === actor.orgId,
          current: row.current,
          licenceExpiry: row.licence_expiry,
        })),
      };
    });
  }

  private async personItems(
    tx: TenantTransaction,
    actor: CompanyActor,
    until: string,
    after: Position | undefined,
    limit: number,
  ): Promise<ExpiryItem[]> {
    const types = viewableTypeIds(
      (permission) => mayCompany(actor, permission),
      await tx
        .select({
          id: documentTypes.id,
          domain: documentTypes.domain,
          health: documentTypes.health,
        })
        .from(documentTypes),
    );
    if (types.length === 0) return [];
    const rows = await tx
      .select({
        documentId: personDocuments.id,
        typeCode: documentTypes.code,
        expiryDate: personDocuments.expiryDate,
        companyOrganisationId: personRecords.employerOrgId,
        personId: personRecords.id,
        workerId: personRecords.workerId,
        userId: personRecords.userId,
      })
      .from(personDocuments)
      .innerJoin(documentTypes, eq(documentTypes.id, personDocuments.documentTypeId))
      .innerJoin(personRecords, eq(personRecords.id, personDocuments.personId))
      .where(
        and(
          eq(personDocuments.state, 'submitted'),
          isNull(personDocuments.deletedAt),
          ne(personRecords.status, 'offboarded'),
          inArray(personDocuments.documentTypeId, types),
          isNotNull(personDocuments.expiryDate),
          lte(personDocuments.expiryDate, until),
          after === undefined
            ? undefined
            : or(
                gt(personDocuments.expiryDate, after[0]),
                and(eq(personDocuments.expiryDate, after[0]), gt(personDocuments.id, after[1])),
              ),
        ),
      )
      .orderBy(asc(personDocuments.expiryDate), asc(personDocuments.id))
      .limit(limit);
    const nameOf = await personNames(tx, rows);
    return rows.map(({ workerId, userId, expiryDate, ...row }) => ({
      ...row,
      kind: 'person' as const,
      expiryDate: expiryDate ?? '',
      personName: nameOf({ workerId, userId }),
    }));
  }

  private async companyItems(
    tx: TenantTransaction,
    actor: CompanyActor,
    until: string,
    after: Position | undefined,
    limit: number,
  ): Promise<ExpiryItem[]> {
    if (!mayCompany(actor, 'company_document:view')) return [];
    // A trade licence is dated by the company register, as its warning is.
    const expiry = companyExpiryDate;
    const rows = await tx
      .select({
        documentId: companyDocuments.id,
        typeCode: documentTypes.code,
        expiryDate: sql<string>`(${expiry})::text`,
        companyOrganisationId: companyDocuments.companyOrgId,
      })
      .from(companyDocuments)
      .innerJoin(documentTypes, eq(documentTypes.id, companyDocuments.documentTypeId))
      .innerJoin(organisations, eq(organisations.id, companyDocuments.companyOrgId))
      .where(
        and(
          eq(companyDocuments.state, 'submitted'),
          isNull(companyDocuments.deletedAt),
          sql`(${expiry}) <= ${until}`,
          after === undefined
            ? undefined
            : or(
                sql`(${expiry}) > ${after[0]}`,
                and(sql`(${expiry}) = ${after[0]}`, gt(companyDocuments.id, after[1])),
              ),
        ),
      )
      .orderBy(asc(expiry), asc(companyDocuments.id))
      .limit(limit);
    return rows.map(({ expiryDate, ...row }) => ({
      ...row,
      kind: 'company' as const,
      expiryDate,
      personId: null,
      personName: null,
    }));
  }
}
