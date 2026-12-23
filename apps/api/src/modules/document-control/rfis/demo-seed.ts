import { RFI_ANSWER_DAYS } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { participants, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RfiAccess, RfiCaller } from './rfi.model.js';
import type { RfiRepository } from './rfi.repository.js';
import type { RfiCommand, RfiService, RfiWithEntries } from './rfi.service.js';

import { DEMO_RFIS, type DemoRfi } from './demo-rfis.js';

export { DEMO_RFIS, type DemoRfi };

export interface DemoRfiPerson {
  readonly userId: string;
  readonly organisationId: string;
}

export interface DemoRfisContext {
  readonly tenantId: string;
  readonly projectId: string;
  readonly raiser: DemoRfiPerson;
  /** Who answers for each company the seed file asks. */
  readonly responders: ReadonlyMap<string, DemoRfiPerson>;
  readonly today: Date;
}

export interface DemoRfisServices {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: Pick<RfiRepository, 'find'>;
  /** The module's service with its clock set to a day of the seed, so that dates read as lived. */
  readonly serviceAt: (at: Date) => Pick<RfiService, 'createIn' | 'runIn'>;
}

/** The seed acts for the people it names; their own rights are the seed data's business. */
const SEEDING: RfiAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
  maySubmit: () => true,
  mayClose: () => true,
  mayRespond: () => true,
  mayReopen: () => true,
};

/**
 * Raises the demo requests through the module's own commands, so numbering, grants and due dates
 * apply as for a user. Each is taken from where it stands to its target, one committed step at a
 * time: a run that failed is finished by the next one, and a second run adds nothing.
 */
export async function seedDemoRfis(
  services: DemoRfisServices,
  context: DemoRfisContext,
): Promise<void> {
  // Oldest first, so that the register's numbers follow the dates.
  for (const demo of [...DEMO_RFIS].sort((a, b) => a.raisedDay - b.raisedDay)) {
    await seedOne(services, context, demo);
  }
}

const DAY_MS = 86_400_000;

/** A request is asked to come sooner than the usual days where the seed file says so. */
const answerDaysOf = ({ raisedDay, dueDay }: DemoRfi) => {
  const days = dueDay - raisedDay;
  return days >= 1 && days < RFI_ANSWER_DAYS ? { answerDays: days } : {};
};

async function seedOne(
  services: DemoRfisServices,
  context: DemoRfisContext,
  demo: DemoRfi,
): Promise<void> {
  const { raiser, projectId, tenantId, today } = context;
  const responder = context.responders.get(demo.addressedCompany);
  if (responder === undefined) {
    throw new Error(`Demo RFIs: nobody answers for "${demo.addressedCompany}"`);
  }
  const at = (day: number) => new Date(today.getTime() + day * DAY_MS);
  const callerOf = (person: DemoRfiPerson): RfiCaller => ({
    tenantId,
    userId: person.userId,
    orgId: person.organisationId,
  });
  const raised = services.serviceAt(at(demo.raisedDay));
  let record =
    (await findDemo(services, context, demo)) ??
    (await inScope(services, context, raiser, async (tx) => {
      const { rfi } = await raised.createIn(tx, callerOf(raiser), projectId, SEEDING, {
        subject: demo.subject,
        question: demo.question,
        lang: 'en',
        disciplineCode: demo.disciplineCode,
        addressedOrganisationId: responder.organisationId,
        place: demo.place,
        ...(demo.drawingRef === undefined ? {} : { drawingRef: demo.drawingRef }),
        ...answerDaysOf(demo),
        ...(demo.criticalPath === true
          ? {
              criticalPath: true,
              blockedDescription: demo.place,
              blockedFrom: at(demo.raisedDay).toISOString().slice(0, 10),
            }
          : {}),
      });
      return rfi;
    }));

  const run = async (
    person: DemoRfiPerson,
    day: number,
    command: RfiCommand,
  ): Promise<RfiWithEntries['rfi']> =>
    inScope(services, context, person, async (tx) => {
      const target = {
        caller: callerOf(person),
        projectId,
        access: SEEDING,
        id: record.id,
      };
      const moved = await services.serviceAt(at(day)).runIn(tx, target, record.rowVersion, command);
      return moved.rfi;
    });

  if (record.state === 'draft') record = await run(raiser, demo.raisedDay, { action: 'issue' });
  if (demo.state === 'open') return;
  const answeredDay = demo.answeredDay ?? demo.raisedDay;
  if (record.state === 'open') {
    record = await run(responder, answeredDay, {
      action: 'answer',
      input: {
        body: demo.answer ?? '',
        lang: 'en',
        costImpact: demo.costImpact ?? false,
        timeImpact: demo.timeImpact ?? false,
      },
    });
  }
  if (demo.state === 'closed' && record.state === 'answered') {
    record = await run(raiser, answeredDay, { action: 'close' });
  }
}

/** The record of an earlier run, found by the raiser's company and the subject. */
async function findDemo(services: DemoRfisServices, context: DemoRfisContext, demo: DemoRfi) {
  const { projectId, raiser } = context;
  return inScope(services, context, raiser, async (tx) => {
    const [row] = await tx
      .select({ id: rfis.id })
      .from(rfis)
      .where(
        and(
          eq(rfis.projectId, projectId),
          eq(rfis.ownerOrgId, raiser.organisationId),
          eq(rfis.subject, demo.subject),
        ),
      );
    return row === undefined ? null : services.repository.find(tx, projectId, row.id);
  });
}

/** The scope a request of this person would have: the company and its seat on the project. */
async function inScope<T>(
  services: DemoRfisServices,
  { tenantId, projectId }: DemoRfisContext,
  person: DemoRfiPerson,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const scope = { tenantId, projectId, partyOrgId: person.organisationId };
  const participantId = await services.database.withScope(scope, async (tx) => {
    const [seat] = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, person.organisationId),
        ),
      );
    if (seat === undefined) throw new Error(`Demo RFIs: ${person.organisationId} is not seated`);
    return seat.id;
  });
  return services.database.withScope({ ...scope, participantId }, work);
}
