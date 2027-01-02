import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { CalendarService } from '../../platform/calendar/calendar.service.js';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { listContracts } from '../contracts/index.js';
import { contractStanding, type TermsCaller } from './commercial-terms.decisions.js';
import {
  DEMO_CONTRACTOR,
  DEMO_EMPLOYER,
  DEMO_EVENTS,
  DEMO_MAIN_CONTRACT,
  DEMO_MOBILISATION,
  DEMO_MONEY_TERMS,
  DEMO_NOTICES,
  DEMO_TERMS,
  DEMO_TERMS_DAY,
} from './demo-terms.js';
import { ContractEventsService } from './events.service.js';
import { MobilisationService } from './mobilisation.service.js';
import { NoticesService } from './notices.service.js';
import {
  contractEvent,
  contractMoneyTerm,
  contractNotice,
  contractTerm,
  mobilisationItem,
} from './persistence/schema.js';
import { type TermsDependencies, TermsService } from './terms.service.js';

export interface DemoTermsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoTermsServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly audit: AuditWriter;
  readonly moneyGuard: MoneyGuard;
  readonly calendars: Pick<CalendarService, 'forTenant'>;
  readonly clock: Clock;
}

/** The seeder holds no role: row security and the parties of the contract still apply. */
const SEEDER: TermsDependencies['decisions'] = {
  require: () => Promise.resolve(),
  may: () => true,
  standing: contractStanding,
};

const FILS_PER_DIRHAM = 100;

interface Seeding {
  readonly tx: TenantTransaction;
  readonly caller: TermsCaller;
  readonly contractId: string;
}

/** Runs `write` on the main contract as the named company, in that company's own scope. */
async function as(
  services: DemoTermsServices,
  context: DemoTermsContext,
  company: string,
  write: (seeding: Seeding) => Promise<void>,
): Promise<void> {
  const { tenantId, projectId, actorId } = context;
  const orgId = context.organisationIds.get(company);
  if (orgId === undefined) throw new Error(`No demo company ${company}.`);
  const [seat] = await services.database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId))),
  );
  if (seat === undefined) throw new Error(`${company} is not on the demo project.`);
  const { participantId } = seat;
  const caller: TermsCaller = {
    principal: { userId: actorId, tenantId, orgId } as Principal,
    projectId,
    participantId,
  };
  const scope = { tenantId, projectId, participantId, partyOrgId: orgId };
  await services.database.withScope(scope, async (tx) => {
    const held = await listContracts(tx, { participantId });
    const main = held.find((one) => one.title === DEMO_MAIN_CONTRACT);
    if (main === undefined) throw new Error(`No demo contract "${DEMO_MAIN_CONTRACT}".`);
    await write({ tx, caller, contractId: main.id });
  });
}

/** The employer states the terms and records the events. */
async function seedTerms(services: DemoTermsServices, context: DemoTermsContext): Promise<void> {
  const today = dubaiDateOf(services.clock.now());
  const effectiveFrom = addDays(today, DEMO_TERMS_DAY);
  const deps = { ...services, decisions: SEEDER };
  const terms = new TermsService(deps);
  const events = new ContractEventsService(deps);

  await as(services, context, DEMO_EMPLOYER, async ({ tx, caller, contractId }) => {
    const stated = await tx
      .select({ key: contractTerm.key })
      .from(contractTerm)
      .where(eq(contractTerm.contractId, contractId));
    for (const spec of DEMO_TERMS) {
      if (stated.some((row) => row.key === spec.key)) continue;
      await terms.create(tx, caller, contractId, { ...spec, effectiveFrom });
    }
    const money = await tx
      .select({ key: contractMoneyTerm.key })
      .from(contractMoneyTerm)
      .where(eq(contractMoneyTerm.contractId, contractId));
    for (const { amountAed, ...spec } of DEMO_MONEY_TERMS) {
      if (money.some((row) => row.key === spec.key)) continue;
      const amount =
        amountAed === undefined
          ? {}
          : { amountMinor: amountAed * FILS_PER_DIRHAM, currency: 'AED' };
      await terms.createMoney(tx, caller, contractId, { ...spec, ...amount, effectiveFrom });
    }
    const recorded = await tx
      .select({ kind: contractEvent.kind })
      .from(contractEvent)
      .where(eq(contractEvent.contractId, contractId));
    for (const { kind, day } of DEMO_EVENTS) {
      if (recorded.some((row) => row.kind === kind)) continue;
      await events.create(tx, caller, contractId, { kind, on: addDays(today, day) });
    }
  });
}

/** The contractor keeps the checklist, and records what is done. */
async function seedMobilisation(
  services: DemoTermsServices,
  context: DemoTermsContext,
): Promise<void> {
  const today = dubaiDateOf(services.clock.now());
  const mobilisation = new MobilisationService({ ...services, decisions: SEEDER });
  await as(services, context, DEMO_CONTRACTOR, async ({ tx, caller, contractId }) => {
    const listed = await tx
      .select({ title: mobilisationItem.title })
      .from(mobilisationItem)
      .where(eq(mobilisationItem.contractId, contractId));
    for (const { dueDay, doneDay, ...spec } of DEMO_MOBILISATION) {
      if (listed.some((row) => row.title === spec.title)) continue;
      const dueOn = addDays(today, dueDay);
      const item = await mobilisation.create(tx, caller, contractId, { ...spec, dueOn });
      if (doneDay === undefined) continue;
      const done = { dueOn, doneOn: addDays(today, doneDay), withdrawn: false };
      const ref = { contractId, itemId: item.id, rowVersion: item.rowVersion };
      await mobilisation.update(tx, caller, ref, done);
    }
  });
}

/** A record of the same key, kind, title or subject keeps: running again adds nothing. */
export async function seedDemoCommercialTerms(
  services: DemoTermsServices,
  context: DemoTermsContext,
): Promise<void> {
  await seedTerms(services, context);
  await seedMobilisation(services, context);

  const today = dubaiDateOf(services.clock.now());
  const notices = new NoticesService({ ...services, decisions: SEEDER });
  const employerOrgId = context.organisationIds.get(DEMO_EMPLOYER) ?? '';
  const [employer] = await services.database.withTenant(context.tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, context.projectId),
          eq(participants.organisationId, employerOrgId),
        ),
      ),
  );
  if (employer === undefined) throw new Error('The developer is not on the demo project.');

  await as(services, context, DEMO_CONTRACTOR, async ({ tx, caller, contractId }) => {
    const served = await tx
      .select({ subject: contractNotice.subject })
      .from(contractNotice)
      .where(eq(contractNotice.contractId, contractId));
    for (const { servedDay, ...spec } of DEMO_NOTICES) {
      if (served.some((row) => row.subject === spec.subject)) continue;
      await notices.create(tx, caller, {
        ...spec,
        contractId,
        servedOn: addDays(today, servedDay),
        servedTo: [employer.participantId],
        replyPeriod: 'notice_reply_period_days',
      });
    }
  });
}
