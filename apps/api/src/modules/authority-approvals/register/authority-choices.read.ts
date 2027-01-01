/** What the authority screens show in place of ids, and may offer in a form. */
import type { AuthorityChoices } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { projectNodes } from '../../../platform/database/reads/project-names.js';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { mayRequest } from '../inspections/inspection.access.js';
import { authorityRequirements } from '../authority-requirements.schema.js';
import type { Caller } from './authority.access.js';

const LIMIT = 500;

export class AuthorityChoiceReads {
  async choices(tx: TenantTransaction, caller: Caller): Promise<AuthorityChoices> {
    const { projectId } = caller;
    const nodes = await projectNodes(tx, projectId);
    const authorities = await tx
      .selectDistinct({ key: authorityRequirements.authorityKey })
      .from(authorityRequirements)
      .where(eq(authorityRequirements.projectId, projectId))
      .orderBy(asc(authorityRequirements.authorityKey));
    return {
      companies: await this.companies(tx, projectId),
      locations: nodes.locations
        .filter((one) => one.isNamable)
        .slice(0, LIMIT)
        .map((one) => one.node),
      authorityKeys: authorities.map((row) => row.key),
      mayRequestVisit: mayRequest(caller),
    };
  }

  /** One row for a company, whatever the number of parts it holds on the project. */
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
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    const byId = new Map<string, AuthorityChoices['companies'][number]>();
    for (const { partyType, ...company } of rows) {
      const held = byId.get(company.id);
      if (held === undefined) byId.set(company.id, { ...company, partyTypes: [partyType] });
      else held.partyTypes.push(partyType);
    }
    return [...byId.values()].slice(0, LIMIT);
  }
}
