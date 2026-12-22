import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectPeople, trades, workers } from '../src/platform/database/schema/index.js';
import { refusal, type RosterFixture, startRosterFixture } from './support/roster-fixture.js';

let fixture: RosterFixture;
let CLIENT: string;
let CONSULTANT: string;
let CONTRACTOR: string;
let MEP: string;
let SUBCONTRACTOR: string;

beforeAll(async () => {
  fixture = await startRosterFixture();
  const { company } = fixture;
  CLIENT = await company({ partyType: 'developer' });
  CONSULTANT = await company({ partyType: 'lead_consultant' });
  CONTRACTOR = await company({ partyType: 'main_contractor' });
  MEP = await company({ partyType: 'enabling_contractor' });
  SUBCONTRACTOR = await company({
    partyType: 'domestic_subcontractor',
    accessMode: 'record_only',
  });
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('who holds a worker', () => {
  it('lets an employer hold its own, and the main contractor those of a record-only one', async () => {
    const own = await fixture.addWorker(MEP, MEP);
    const held = await fixture.addWorker(CONTRACTOR, SUBCONTRACTOR);

    await expect(fixture.assign(MEP, MEP, own)).resolves.toBeDefined();
    await expect(fixture.assign(CONTRACTOR, SUBCONTRACTOR, held)).resolves.toBeDefined();
  });

  it.each([
    ['the main contractor for an employer with logins', CONTRACTOR, MEP],
    ['another company for a record-only employer', MEP, SUBCONTRACTOR],
    ['the client for a record-only employer', CLIENT, SUBCONTRACTOR],
    ['a record-only employer for itself', SUBCONTRACTOR, SUBCONTRACTOR],
  ])('refuses %s', async (_name, holder, employer) => {
    expect(await refusal(fixture.addWorker(holder, employer))).toBe('worker_holder_rule');
  });

  it('refuses a row written in another company’s name', async () => {
    const forged = fixture.asParty(CONSULTANT, (transaction) =>
      transaction.insert(workers).values({
        tenantId: fixture.tenantId,
        ownerOrgId: MEP,
        employerOrgId: MEP,
        fullName: 'Forged',
      }),
    );

    expect(await refusal(forged)).toBe('42501');
  });

  it('refuses an assignment on a project the employer is not on', async () => {
    const own = await fixture.addWorker(MEP, MEP);

    expect(await refusal(fixture.assign(MEP, MEP, own, fixture.projectIds.other))).toBe(
      'project_person_holder_rule',
    );
  });

  it('refuses an assignment that names another employer than the worker has', async () => {
    const own = await fixture.addWorker(MEP, MEP);

    expect(await refusal(fixture.assign(MEP, CONTRACTOR, own))).toBe('project_person_holder_rule');
    const held = await fixture.addWorker(CONTRACTOR, SUBCONTRACTOR);
    expect(await refusal(fixture.assign(CONTRACTOR, CONTRACTOR, held))).toBe(
      'project_person_worker_fk',
    );
  });
});

describe('who reads a named worker', () => {
  it.each([
    ['the client', CLIENT],
    ['the consultant', CONSULTANT],
    ['another contractor', CONTRACTOR],
  ])('shows %s no row of a company’s people', async (_name, reader) => {
    const id = await fixture.addWorker(MEP, MEP, 'Held By Mep');
    await fixture.assign(MEP, MEP, id);

    const seen = await fixture.asParty(reader, async (transaction) => ({
      people: await transaction.select().from(workers).where(eq(workers.id, id)),
      roster: await transaction.select().from(projectPeople).where(eq(projectPeople.workerId, id)),
    }));
    const own = await fixture.asParty(MEP, (transaction) =>
      transaction.select().from(projectPeople).where(eq(projectPeople.workerId, id)),
    );

    expect(seen).toEqual({ people: [], roster: [] });
    expect(own).toHaveLength(1);
  });

  it('shows the main contractor and the client no row of a consultant’s own people', async () => {
    const id = await fixture.addWorker(CONSULTANT, CONSULTANT, 'Held By Consultant');

    for (const reader of [CONTRACTOR, CLIENT]) {
      const seen = await fixture.asParty(reader, (transaction) =>
        transaction.select().from(workers).where(eq(workers.id, id)),
      );
      expect(seen).toEqual([]);
    }
  });

  it('refuses an assignment written in another company’s name', async () => {
    const own = await fixture.addWorker(MEP, MEP);
    const forged = fixture.asParty(CONSULTANT, (transaction) =>
      transaction
        .insert(projectPeople)
        .values(fixture.assignment(MEP, MEP, own, fixture.projectIds.main)),
    );

    expect(await refusal(forged)).toBe('42501');
  });

  it('keeps an assignment inside its project', async () => {
    const seen = await fixture.asParty(
      MEP,
      (transaction) => transaction.select().from(projectPeople),
      fixture.projectIds.other,
    );

    expect(seen).toEqual([]);
  });

  it('refuses a delete', async () => {
    const deletion = fixture.asParty(MEP, (transaction) => transaction.delete(workers));

    expect(await refusal(deletion)).toBe('42501');
  });

  it('refuses a second open assignment of one worker', async () => {
    const own = await fixture.addWorker(MEP, MEP);
    await fixture.assign(MEP, MEP, own);

    expect(await refusal(fixture.assign(MEP, MEP, own))).toBe('project_person_open_unique');
  });
});

describe('trades', () => {
  it('are read, never written, by the application', async () => {
    const write = fixture.database.withTenant(fixture.tenantId, (transaction) =>
      transaction
        .insert(trades)
        .values({ tenantId: fixture.tenantId, code: 'x', nameEn: 'X', nameAr: 'س' }),
    );

    expect(await refusal(write)).toBe('42501');
  });
});
