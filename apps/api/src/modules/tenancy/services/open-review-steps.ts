/**
 * Whether removing a person would leave an approval with nobody to act on it. A step is handed out
 * again only by its own reassignment (ADR-0014 D2), so the removal is refused until somebody else
 * holds it. Each project is read in the company's own scope, where its work items are visible.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { conWorkItem, workItem } from '../../platform/workflow/index.js';
import { TENANCY_RULES, TenancyRuleError } from '../domain/tenancy.errors.js';
import { CompanyPeopleRepository } from '../repositories/company-people.repository.js';

@Injectable()
export class OpenReviewSteps {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CompanyPeopleRepository) private readonly people: CompanyPeopleRepository,
  ) {}

  async requireNoneHeldAlone(
    tenantId: string,
    companyId: string,
    membershipId: string,
  ): Promise<void> {
    const seats = await this.database.withTenant(tenantId, async (tx) => {
      const member = await this.people.member(tx, companyId, membershipId);
      return member === undefined
        ? []
        : (await this.people.seatsOf(tx, member.userId, companyId)).map((seat) => ({
            ...seat,
            userId: member.userId,
          }));
    });
    await this.requireNoneOnSeats(tenantId, companyId, seats);
  }

  async requireNoneOnSeats(
    tenantId: string,
    companyId: string,
    seats: readonly { projectId: string; participantId: string; userId: string }[],
  ): Promise<void> {
    for (const { projectId, participantId, userId } of seats) {
      const scope = { tenantId, projectId, participantId, partyOrgId: companyId };
      const isAlone = await this.database.withScope(scope, async (tx) => {
        for (const table of [workItem, conWorkItem]) {
          if (await holdsAlone(tx, table, userId)) return true;
        }
        return false;
      });
      if (isAlone) {
        throw new TenancyRuleError(
          TENANCY_RULES.openStepHeldAlone,
          'This person is the only one who can act on an open review step. Have it reassigned first.',
        );
      }
    }
  }
}

async function holdsAlone(
  tx: TenantTransaction,
  table: typeof workItem | typeof conWorkItem,
  userId: string,
): Promise<boolean> {
  const held = await tx
    .select({ stepId: table.stepId })
    .from(table)
    .where(and(eq(table.ownerUserId, userId), eq(table.status, 'open')));
  for (const { stepId } of held) {
    const [other] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.stepId, stepId), eq(table.status, 'open'), ne(table.ownerUserId, userId)))
      .limit(1);
    if (other === undefined) return true;
  }
  return false;
}
