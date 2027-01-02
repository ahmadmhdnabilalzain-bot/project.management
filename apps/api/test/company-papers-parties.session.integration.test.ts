import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Company,
  type CompanyPapers,
  NAME,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * Who gets the names of people from the reads behind the screens of a company's papers: the
 * employer's own people with a job that opens staff papers, and nobody else (L-061, RULINGS §29).
 * For a record-only subcontractor the main contractor is the employer's stand-in (RULINGS §14).
 * Each reader signs in, so the roles are the ones the session source reads from the database.
 */

/** The three reads. `people` carries each person's paper counts. */
const READS = ['expiry-watch', 'held-companies', 'people'] as const;

let world: CompanyPapers;
let employer: Company;
let subcontractor: string;
/** What only the employer's own people may be told. */
let secrets: readonly string[];

const soon = () => new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  world = await startCompanyPapers();
  employer = await world.signedIn(['hr_officer']);
  subcontractor = await world.recordOnlySubcontractor();
  const own = await world.newPerson(employer);
  const held = await world.newPerson(employer, { employerOrganisationId: subcontractor });
  const documents: string[] = [];
  for (const person of [own, held]) {
    documents.push(
      await world.submitted(employer, `people/${person.id}/documents`, {
        documentTypeId: await world.typeId('P-PASSPORT'),
        number: NUMBER,
        issueDate: '2020-01-01',
        expiryDate: soon(),
      }),
    );
  }
  secrets = [NAME, own.id, held.id, ...documents];
});

afterAll(() => world.stop());

function expectNothing(text: string): void {
  for (const secret of secrets) expect(text).not.toContain(secret);
}

/** 404 on the employer's path, and nothing of the employer's on any other. */
async function expectShutOut(reader: Company): Promise<void> {
  for (const read of READS) {
    for (const organisationId of [employer.who.organisationId, subcontractor]) {
      const reply = await reader.call('GET', reader.path(read, organisationId));
      expect([read, reply.status]).toEqual([read, 404]);
      expectNothing(reply.text);
    }
  }
}

describe('the employer’s own people', () => {
  it.each(['hr_officer', 'timekeeper_hr'])(
    'with the job of %s read its people and those it holds for a record-only subcontractor',
    async (role) => {
      const colleague = await world.people.colleague(world.projectId, employer.who);
      await world.run(
        `insert into organisation_member_roles (tenant_id, membership_id, role_key)
         select tenant_id, id, $2 from memberships where user_id = $1`,
        [colleague.userId, role],
      );
      const reader = await world.browserOf(colleague);

      for (const read of READS) {
        const reply = await reader.get(read);
        expect([read, reply.status], reply.text).toEqual([read, 200]);
        expect(reply.text).not.toContain(NUMBER);
      }
      const watch = await reader.get('expiry-watch');
      for (const secret of secrets) expect(watch.text).toContain(secret);
    },
  );

  it.each(['project_manager', 'hr_officer', 'timekeeper_hr', 'hse_manager'])(
    'with only the project seat of %s get nothing',
    async (seatRole) => {
      const colleague = await world.people.colleague(world.projectId, employer.who, seatRole);

      await expectShutOut(await world.browserOf(colleague));
    },
  );

  it('who only administer the company get nothing', async () => {
    const colleague = await world.people.colleague(world.projectId, employer.who);
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'organisation_admin' from memberships where user_id = $1`,
      [colleague.userId],
    );

    await expectShutOut(await world.browserOf(colleague));
  });
});

describe('another company on the same project', () => {
  it.each([
    ['the client', 'developer'],
    ['the client’s project manager', 'pmc'],
    ['the lead consultant', 'lead_consultant'],
    ['the supervision consultant', 'supervision_consultant'],
  ])('%s gets nothing, even with the staff jobs in its own company', async (_who, partyType) => {
    const reader = await world.signedIn(['hr_officer', 'timekeeper_hr'], { partyType });

    await expectShutOut(reader);
    // The staff jobs open nothing in a company of this kind, its own included (RULINGS §29).
    for (const read of READS) {
      expect([read, (await reader.get(read)).status]).toEqual([read, 404]);
    }
  });

  it.each(['main_contractor', 'enabling_contractor'])(
    'another %s’s HR officer reads only their own company’s people',
    async (partyType) => {
      const reader = await world.signedIn(['hr_officer'], { partyType });

      await expectShutOut(reader);
      for (const read of READS) {
        const reply = await reader.get(read);
        expect([read, reply.status]).toEqual([read, 200]);
        expectNothing(reply.text);
      }
      // Until contract parties exist, every main contractor on a project oversees its
      // subcontractors (RULINGS §12): it may name the company, and reads none of its people.
      const held = await reader.get('held-companies');
      expect(held.text.includes(subcontractor)).toBe(partyType === 'main_contractor');
    },
  );

  it.each(['tenant_admin', 'read_only_auditor'])('the host’s %s gets nothing', async (role) => {
    const reader = await world.signedIn([role], { host: true });

    await expectShutOut(reader);
  });

  it('a stranger’s id is answered as the employer’s is', async () => {
    const reader = await world.signedIn(['hr_officer']);
    for (const read of READS) {
      const theirs = await reader.call('GET', reader.path(read, employer.who.organisationId));
      const nobody = await reader.call('GET', reader.path(read, randomUUID()));
      expect([theirs.status, theirs.body.code]).toEqual([nobody.status, nobody.body.code]);
    }
  });
});
