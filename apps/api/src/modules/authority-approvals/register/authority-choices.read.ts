/** What the authority screens show in place of ids, and may offer in a form. */
import type { AuthorityChoices } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { projectNodes } from '../../../platform/database/reads/project-names.js';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { authorityRequirements } from '../authority-requirements.schema.js';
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
   * One row for a company, whatever the number of parts it holds on the project. A company that
   * has left is still listed, to name what it left behind; `isActive` keeps it out of the pickers.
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
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)))
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    const byId = new Map<string, AuthorityChoices['companies'][number]>();
    for (const { partyType, status, ...company } of rows) {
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
}
