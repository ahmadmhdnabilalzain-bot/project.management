import type { Principal } from '@pm/policy';
import type { PaymentClaimActionInput } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../platform/calendar/working-calendar.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projects } from '../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { demoContractReference } from '../contracts/demo-seed.js';
import { contract, contractParty } from '../contracts/persistence/schema.js';
import { DEMO_CLAIMS, type DemoClaim } from './demo-claims.js';
import { PaymentClaimAmountService } from './payment-claim-amount.service.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import { PaymentClaimService } from './payment-claim.service.js';
import { paymentClaim } from './persistence/schema.js';

export interface DemoClaimsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the steps and the audit trail name, for a company that has none in `signers`. */
  readonly actorId: string;
  /**
   * A company's own person, by organisation. A company reads the names on its own steps, so a
   * company whose people sign in to the demo needs one of them here.
   */
  readonly signers?: ReadonlyMap<string, string>;
  /** The day the demo's days count from. */
  readonly today: Date;
}

export interface DemoClaimsServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly grants: RecordGrantService;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly moneyGuard: MoneyGuard;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
}

type Place = 'contractor' | 'engineer' | 'employer';
interface Company {
  readonly participantId: string;
  readonly organisationId: string;
}

/** The seeder holds no role: the register's own checks on company and stage of the claim apply. */
const SEEDER: Pick<ClaimDecisions, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => false,
};

interface Taken {
  readonly by: Place;
  readonly day: number;
  readonly input: PaymentClaimActionInput;
}

/** The steps that bring a claim to where the demo shows it, with the day of each. */
function stepsOf(claim: DemoClaim, dayText: (day: number) => string): readonly Taken[] {
  const steps: Taken[] = [
    {
      by: 'contractor',
      day: claim.submittedDay,
      input: { action: 'submit', dueOn: dayText(claim.dueDay) },
    },
  ];
  if (claim.certifiedDay === null) return steps;
  steps.push(
    { by: 'engineer', day: claim.submittedDay + 1, input: { action: 'accept' } },
    { by: 'engineer', day: claim.certifiedDay, input: { action: 'certify' } },
  );
  if (claim.paidDay === null) return steps;
  steps.push({
    by: 'contractor',
    day: claim.paidDay,
    input: { action: 'record_payment', paidOn: dayText(claim.paidDay) },
  });
  return steps;
}

/**
 * Writes the demo claims as their companies would, each step in the scope of the company that takes
 * it. A contract that has a claim of the number keeps it, so running it again adds only what is
 * missing. It needs the demo contracts.
 */
export async function seedDemoPaymentClaims(
  services: DemoClaimsServices,
  context: DemoClaimsContext,
): Promise<void> {
  for (const claim of DEMO_CLAIMS) await seedClaim(services, context, claim);
}

async function seedClaim(
  services: DemoClaimsServices,
  context: DemoClaimsContext,
  claim: DemoClaim,
): Promise<void> {
  const { tenantId, projectId } = context;
  const found = await services.database.withScope({ tenantId, projectId }, (tx) =>
    contractAndCompanies(tx, projectId, claim.contract),
  );
  let now = context.today;
  const dayText = (day: number) => addDays(dubaiDateOf(context.today), day);
  const clock = { now: () => now };
  const claims = new PaymentClaimService({ ...services, decisions: SEEDER, clock });
  const amounts = new PaymentClaimAmountService({
    decisions: SEEDER,
    audit: services.audit,
    clock,
  });
  const at = (day: number) => {
    now = new Date(context.today.getTime() + day * 86_400_000);
  };
  const run = <T>(
    place: Place,
    work: (tx: TenantTransaction, caller: ClaimCaller) => Promise<T>,
  ): Promise<T> => {
    const company = found.companies[place];
    const scope = {
      tenantId,
      projectId,
      participantId: company.participantId,
      partyOrgId: company.organisationId,
    };
    return services.database.withScope(scope, (tx) => work(tx, callerFor(context, company)));
  };

  const existing = await run('contractor', (tx) =>
    tx
      .select({ id: paymentClaim.id })
      .from(paymentClaim)
      .where(and(eq(paymentClaim.contractId, found.id), eq(paymentClaim.claimNo, claim.claimNo))),
  );
  if (existing.length > 0) return;

  at(claim.submittedDay);
  const { id } = await run('contractor', (tx, caller) =>
    claims.create(tx, caller, {
      contractId: found.id,
      claimNo: claim.claimNo,
      periodFrom: dayText(claim.submittedDay - 30),
      periodTo: dayText(claim.submittedDay - 1),
    }),
  );
  await run('contractor', (tx, caller) =>
    amounts.write(
      tx,
      caller,
      id,
      { currency: 'AED', amountMinor: claim.amountAed * 100 },
      undefined,
    ),
  );
  let version = 1;
  for (const taken of stepsOf(claim, dayText)) {
    at(taken.day);
    const after = await run(taken.by, (tx, caller) =>
      claims.act(tx, caller, id, taken.input, version),
    );
    version = after.rowVersion;
  }
}

function callerFor(context: DemoClaimsContext, company: Company): ClaimCaller {
  const principal: Principal = {
    userId: context.signers?.get(company.organisationId) ?? context.actorId,
    tenantId: context.tenantId,
    orgId: company.organisationId,
    partyType: 'contractor',
    partyTypeId: '',
    suspended: false,
    assignments: [],
  };
  return { principal, projectId: context.projectId, participantId: company.participantId };
}

async function contractAndCompanies(
  tx: TenantTransaction,
  projectId: string,
  seedId: string,
): Promise<{ readonly id: string; readonly companies: Record<Place, Company> }> {
  const [project] = await tx
    .select({ code: projects.code })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project?.code) throw new Error('Demo claims: the project has no code.');
  const reference = demoContractReference(project.code, seedId);
  const rows = await tx
    .select({
      id: contract.id,
      role: contractParty.role,
      participantId: participants.id,
      organisationId: participants.organisationId,
    })
    .from(contract)
    .innerJoin(contractParty, eq(contractParty.contractId, contract.id))
    .innerJoin(participants, eq(participants.id, contractParty.participantId))
    .where(
      and(
        eq(contract.projectId, projectId),
        eq(contract.reference, reference),
        inArray(contractParty.role, ['contractor', 'employer', 'engineer']),
      ),
    );
  const [first] = rows;
  const held = (role: Place): Company => {
    const row = rows.find((candidate) => candidate.role === role);
    if (row === undefined) throw new Error(`Demo contract ${reference} has no ${role}.`);
    return { participantId: row.participantId, organisationId: row.organisationId };
  };
  if (first === undefined) throw new Error(`No demo contract ${reference}: seed contracts first.`);
  return {
    id: first.id,
    companies: {
      contractor: held('contractor'),
      employer: held('employer'),
      engineer: held('engineer'),
    },
  };
}
