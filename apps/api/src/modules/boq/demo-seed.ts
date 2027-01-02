/**
 * The demo bill of the main contractor: created, loaded from a file and priced through the
 * module's own services, in the scope of the company that owns it. A second run adds nothing.
 */
import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { systemClock } from '../../platform/events/clock.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { BoqImportService } from './boq-import.service.js';
import { BoqPriceService } from './boq-price.service.js';
import type { BoqAccess, BoqCaller } from './boq.access.js';
import { readQuantities, readRates } from './boq.import.js';
import { BoqService } from './boq.service.js';
import { boqBill } from './persistence/schema.js';

export const DEMO_BILL_TITLE = 'Substructure and superstructure';

/** Synthetic quantities and rates. A row with a number and no unit opens a section. */
export const DEMO_BILL_ROWS = [
  'Item No,Description,Description (Arabic),Unit,Qty,Rate,Amount',
  'A,Earthworks',
  'A.1,Excavation to reduced level,حفر حتى منسوب التأسيس,m3,18500,28,',
  'A.2,Dewatering for the basement,نزح المياه للقبو,sum,1,,640000',
  'B,Concrete works',
  'B.1,Blinding concrete grade C20,خرسانة نظافة رتبة C20,m3,620,385,',
  'B.2,Raft foundation concrete grade C50,خرسانة اللبشة رتبة C50,m3,4200,560,',
  'B.3,High yield reinforcement,حديد تسليح عالي المقاومة,t,980,3150,',
  'B.4,Formwork to suspended slabs,شدة الأسقف المعلقة,m2,26800,115,',
] as const;

export interface DemoBoqServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly grants: RecordGrantService;
  readonly audit: AuditWriter;
}

export interface DemoBoqContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** The main contractor, whose bill it is. */
  readonly organisationId: string;
}

/** The seeder holds no role: row security still keeps the bill to its company. */
const SEEDER: Pick<BoqAccess, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => false,
};

export async function seedDemoBoq(
  { database, grants, audit }: DemoBoqServices,
  { tenantId, projectId, actorId, organisationId }: DemoBoqContext,
): Promise<void> {
  const [company] = await database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(
        and(eq(participants.projectId, projectId), eq(participants.organisationId, organisationId)),
      ),
  );
  if (company === undefined) throw new Error('Demo bill: the contractor is not on the project.');
  const { participantId } = company;
  const principal: Principal = {
    userId: actorId,
    tenantId,
    orgId: organisationId,
    partyType: 'contractor',
    partyTypeId: '',
    suspended: false,
    assignments: [],
  };
  const caller: BoqCaller = { principal, projectId, participantId };
  const scope = { tenantId, projectId, participantId, partyOrgId: organisationId };
  const bills = new BoqService({
    access: SEEDER,
    grants,
    audit,
    // The seeder sends no bill, so nobody has a step to decide on one.
    lastReturn: () => Promise.resolve(null),
    openStep: () => Promise.resolve(null),
  });
  const content = Buffer.from(DEMO_BILL_ROWS.join('\n'), 'utf8').toString('base64');

  // One transaction, so that a run that fails leaves no half-filled bill for the next to skip.
  await database.withScope(scope, async (tx) => {
    if (await hasDemoBill(tx, projectId)) return;
    const { id } = await bills.create(tx, caller, { title: DEMO_BILL_TITLE });
    await new BoqImportService(bills, audit).load(tx, caller, id, readQuantities(content));
    const prices = new BoqPriceService({ bills, audit, clock: systemClock });
    await prices.load(tx, caller, id, readRates(content));
  });
}

async function hasDemoBill(tx: TenantTransaction, projectId: string): Promise<boolean> {
  const found = await tx
    .select({ id: boqBill.id })
    .from(boqBill)
    .where(and(eq(boqBill.projectId, projectId), eq(boqBill.title, DEMO_BILL_TITLE)));
  return found.length > 0;
}
