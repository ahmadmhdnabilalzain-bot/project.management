import { and, eq, inArray, sql } from 'drizzle-orm';
import { rfiEntries, rfis } from '../../../platform/database/schema/index.js';
import type { SearchSource } from '../../../platform/search/index.js';
import { rfiAccess } from './rfi.access.js';
import type { RfiRepository } from './rfi.repository.js';
import { RFI_RECORD_TYPE } from './rfi.schema.js';

/**
 * Requests for information in search. Row security gives each company the requests and entries it
 * holds, and the policy narrows them exactly as on the register.
 */
export function rfiSearchSource(repository: RfiRepository): SearchSource {
  return {
    kind: 'rfi',
    recordType: RFI_RECORD_TYPE,
    find: async (tx, { principal, projectId }, match) => {
      const entries = sql`(select string_agg(e.body, ' ') from ${rfiEntries} e
        where e.rfi_id = ${rfis.id})`;
      const candidates = await tx
        .select({ id: rfis.id })
        .from(rfis)
        .where(
          and(
            eq(rfis.projectId, projectId),
            match(
              sql`${rfis.ref}`,
              rfis.subject,
              rfis.question,
              rfis.place,
              rfis.drawingRef,
              rfis.specSection,
              entries,
            ),
          ),
        );
      if (candidates.length === 0) return [];
      const access = rfiAccess(principal, projectId);
      const rows = await repository.page(tx, projectId, {
        ids: candidates.map((row) => row.id),
        limit: candidates.length,
      });
      const seen = rows.filter((row) => access.mayView(row));
      if (seen.length === 0) return [];
      const answers = await tx
        .select({ id: rfiEntries.rfiId, body: rfiEntries.body })
        .from(rfiEntries)
        .where(
          inArray(
            rfiEntries.rfiId,
            seen.map((rfi) => rfi.id),
          ),
        );
      return seen.map((rfi) => ({
        id: rfi.id,
        reference: rfi.ref,
        titleEn: rfi.lang === 'en' ? rfi.subject : null,
        titleAr: rfi.lang === 'ar' ? rfi.subject : null,
        body: [
          rfi.question,
          rfi.place,
          rfi.drawingRef,
          rfi.specSection,
          ...answers.filter((entry) => entry.id === rfi.id).map((entry) => entry.body),
        ],
        updatedAt: rfi.updatedAt,
      }));
    },
  };
}
