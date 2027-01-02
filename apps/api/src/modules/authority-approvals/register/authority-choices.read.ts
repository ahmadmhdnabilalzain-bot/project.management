/** What the authority screens show in place of ids, and may offer in a form. */
import type { AuthorityChoices } from '@pm/contracts';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { union } from 'drizzle-orm/pg-core';
import { projectNodes } from '../../../platform/database/reads/project-names.js';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { authorityRequirements } from '../authority-requirements.schema.js';
import {
  authorityInspectionActions,
  authorityInspectionAttendees,
  authorityInspections,
} from '../inspections/inspections.schema.js';
import { authorityPenalties } from '../penalties/penalties.schema.js';
import type { Caller } from './authority.access.js';

export class AuthorityChoiceReads {
  async choices(tx: TenantTransaction, { projectId }: Caller): Promise<AuthorityChoices> {
    const nodes = await projectNodes(tx, projectId);
    const authorities = await tx
      .selectDistinct({ key: authorityRequirements.authorityKey })
      .from(authorityRequirements)
      .where(eq(authorityRequirements.projectId, projectId))
      .orderBy(asc(authorityRequirements.authorityKey));
    return {
      companies: await this.companies(tx, projectId),
      // Never cut: the screens also name the places of existing records from this list.
      locations: nodes.locations.filter((one) => one.isNamable).map((one) => one.node),
      authorityKeys: authorities.map((row) => row.key),
    };
  }

  /**
   * One row for a company, whatever the number of parts it holds on the project. A suspended one,
   * and a removed one that a record names, are listed so the record can be read; `isActive` keeps
   * them out of the pickers. A company only invited is nobody's to know of.
   */
  private async companies(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<AuthorityChoices['companies']> {
    const rows = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        partyType: participants.partyType,
        status: participants.status,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          isNull(participants.deletedAt),
          ne(participants.status, 'invited'),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    // An invitation withdrawn unanswered ends as `removed` too: only a record tells them apart.
    const named = await this.namedByRecords(tx, projectId);
    const byId = new Map<string, AuthorityChoices['companies'][number]>();
    for (const { partyType, status, ...company } of rows) {
      if (status === 'removed' && !named.has(company.id)) continue;
      const isActive = status === 'active';
      const held = byId.get(company.id);
      if (held === undefined) {
        byId.set(company.id, { ...company, partyTypes: [partyType], isActive });
      } else {
        held.partyTypes.push(partyType);
        held.isActive ||= isActive;
      }
    }
    return [...byId.values()];
  }

  /** The companies an authority record the reader sees names. */
  private async namedByRecords(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string | null>> {
    const rows = await union(
      tx
        .select({ id: sql<string | null>`${authorityInspections.hostOrgId}` })
        .from(authorityInspections)
        .where(eq(authorityInspections.projectId, projectId)),
      tx
        .select({ id: authorityInspectionActions.assignedOrgId })
        .from(authorityInspectionActions)
        .where(eq(authorityInspectionActions.projectId, projectId)),
      tx
        .select({ id: authorityInspectionAttendees.orgId })
        .from(authorityInspectionAttendees)
        .where(eq(authorityInspectionAttendees.projectId, projectId)),
      tx
        .select({ id: authorityPenalties.issuedToOrgId })
        .from(authorityPenalties)
        .where(eq(authorityPenalties.projectId, projectId)),
      tx
        .select({ id: authorityRequirements.obtainedByOrgId })
        .from(authorityRequirements)
        .where(eq(authorityRequirements.projectId, projectId)),
    );
    return new Set(rows.map((row) => row.id));
  }
}
