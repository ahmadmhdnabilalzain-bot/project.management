import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import {
  draft,
  type Member,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** Who a tender is sent to. Only its members learn the names; nobody else learns there are any. */
let world: TenderWorld;
let consultant: Member;
let developer: Member;
let bidder: string;

const company = async (name: string, partyType = 'main_contractor') => {
  const id = randomUUID();
  await world.run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, array[$4])`,
    [id, TENANT, name, partyType],
  );
  return id;
};

const organisationOf = async (member: Member) => {
  const [row] = await world.run<{ org_id: string }>(
    `select organisation_id as org_id from participants where id = $1`,
    [member.participantId],
  );
  return row?.org_id ?? '';
};

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  ({ consultant, developer } = world.members);
  bidder = await company('Gulf Builders');
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const invitations = (tenderId: string) => `${tendersUrl()}/${tenderId}/invitations`;

const drafted = async () => {
  const response = await draft(consultant, ownerTender(developer.participantId));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

const invite = (member: Member, tenderId: string, bidderOrgId: string, key = randomUUID()) =>
  member.browser.request(
    'POST',
    invitations(tenderId),
    writeHeaders({ 'idempotency-key': `"${key}"` }),
    undefined,
    { bidderOrgId },
  );

const remove = (member: Member, tenderId: string, invitationId: string) =>
  member.browser.request('DELETE', `${invitations(tenderId)}/${invitationId}`, writeHeaders());

const invited = async (member: Member, tenderId: string) => {
  const response = await member.browser.request('GET', invitations(tenderId));
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { id: string; bidderOrgId: string; nameEn: string }[] }>().data;
};

describe('the runner of an owner tender', () => {
  it('invites a company, which the employer can read', async () => {
    const id = await drafted();

    const response = await invite(consultant, id, bidder);

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      bidderOrgId: bidder,
      nameEn: 'Gulf Builders',
      status: 'invited',
    });
    expect(await invited(developer, id)).toHaveLength(1);
  });

  it('gets the same answer again for a repeated request, and one invitation', async () => {
    const id = await drafted();
    const key = randomUUID();

    const first = await invite(consultant, id, bidder, key);
    const again = await invite(consultant, id, bidder, key);

    expect(again.statusCode, again.body).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect(await invited(consultant, id)).toHaveLength(1);
  });

  it('withdraws an invitation from a draft', async () => {
    const id = await drafted();
    const { id: invitationId } = (await invite(consultant, id, bidder)).json<{ id: string }>();

    const response = await remove(consultant, id, invitationId);

    expect(response.statusCode, response.body).toBe(200);
    expect(await invited(consultant, id)).toEqual([]);
  });

  it('does not withdraw through another tender of its own', async () => {
    const [first, second] = [await drafted(), await drafted()];
    const { id: invitationId } = (await invite(consultant, first, bidder)).json<{ id: string }>();

    expect((await remove(consultant, second, invitationId)).statusCode).toBe(404);
    expect(await invited(consultant, first)).toHaveLength(1);
  });

  it('invites a company only once', async () => {
    const id = await drafted();
    await invite(consultant, id, bidder);

    const again = await invite(consultant, id, bidder);

    expect(again.statusCode, again.body).toBe(422);
    expect(again.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it.each(['nobody', 'the employer', 'the runner itself', 'a removed company'])(
    'cannot invite %s',
    async (who) => {
      const removed = await company('Closed Trading');
      await world.run(`update organisations set deleted_at = now() where id = $1`, [removed]);
      const targets: Record<string, string> = {
        nobody: randomUUID(),
        'the employer': await organisationOf(developer),
        'the runner itself': await organisationOf(consultant),
        'a removed company': removed,
      };

      const response = await invite(consultant, await drafted(), targets[who] ?? '');

      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    },
  );

  it('keeps the names out of the log', async () => {
    await invite(consultant, await drafted(), await company('Secretive Contracting'));

    expect(world.logLines.join('')).not.toContain('Secretive Contracting');
  });
});

describe('everybody else', () => {
  let id: string;
  let invitationId: string;
  beforeAll(async () => {
    id = await drafted();
    invitationId = (await invite(consultant, id, bidder)).json<{ id: string }>().id;
  });
  it.each(['pmc', 'runner', 'otherContractor'] as const)(
    'finds no invitations as the %s',
    async (key) => {
      const member = world.members[key];
      expect((await member.browser.request('GET', invitations(id))).statusCode).toBe(404);
      expect((await invite(member, id, bidder)).statusCode).toBe(404);
      expect((await remove(member, id, invitationId)).statusCode).toBe(404);
    },
  );

  it('the employer may read but neither invite nor withdraw', async () => {
    expect((await invite(developer, id, bidder)).statusCode).toBe(403);
    expect((await remove(developer, id, invitationId)).statusCode).toBe(403);
  });
});

describe('a subcontractor named by the main contractor', () => {
  it('is invited to its subcontract tender, which the consultant never learns of', async () => {
    const { runner } = world.members;
    for (const [from, to] of [
      ['design', 'tender'],
      ['tender', 'award'],
      ['award', 'construction'],
    ]) {
      await world.run(
        `insert into project_stage_transitions
           (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
            evidence_id)
         values ($1, $2, $3, $4, 'guard_met', 'Moved on', 'contract', gen_random_uuid())`,
        [TENANT, PROJECT, from, to],
      );
    }
    const tender = (await draft(runner, subcontract(runner))).json<{ id: string }>().id;
    const electrician = await company('Spark MEP', 'domestic_subcontractor');

    const response = await invite(runner, tender, electrician);

    expect(response.statusCode, response.body).toBe(201);
    const hidden = await consultant.browser.request('GET', invitations(tender));
    expect(hidden.statusCode).toBe(404);
  });
});

/** The same with no service in the way (RULINGS §18). */
describe('the database', () => {
  it('shows and changes the invitations of a tender only for its members', async () => {
    // An MEP tender: it may still be drafted after the stage has moved on above.
    const created = await draft(consultant, ownerTender(developer.participantId, 'mep_contract'));
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();
    expect((await invite(consultant, id, bidder)).statusCode).toBe(201);
    const { otherContractor } = world.members;
    const organisationOfOutsider = await organisationOf(otherContractor);
    const outsider = {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: otherContractor.participantId,
    };

    await world.database.withScope(outsider, async (tx) => {
      const seen = await tx.execute(sql`select 1 from tender_invitations where tender_id = ${id}`);
      const removed = await tx.execute(sql`delete from tender_invitations where tender_id = ${id}`);

      expect([seen.rowCount, removed.rowCount]).toEqual([0, 0]);
    });
    const added = world.database.withScope(outsider, (tx) =>
      tx.execute(sql`
        insert into tender_invitations (tenant_id, project_id, tender_id, bidder_org_id,
          invited_by)
        values (${TENANT}, ${PROJECT}, ${id}, ${organisationOfOutsider}, ${otherContractor.userId})`),
    );

    await expect(added).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  /** A suspended member still sees the tender, so only the write policy stops the removal. */
  it('lets a suspended member read an invitation and not remove it', async () => {
    const created = await draft(consultant, ownerTender(developer.participantId, 'mep_contract'));
    const { id } = created.json<{ id: string }>();
    expect((await invite(consultant, id, bidder)).statusCode).toBe(201);
    const setStatus = (status: string) =>
      world.run(`update participants set status = $2 where id = $1`, [
        consultant.participantId,
        status,
      ]);
    await setStatus('suspended');
    try {
      const runner = {
        tenantId: TENANT,
        projectId: PROJECT,
        participantId: consultant.participantId,
      };
      await world.database.withScope(runner, async (tx) => {
        const seen = await tx.execute(
          sql`select 1 from tender_invitations where tender_id = ${id}`,
        );
        const removed = await tx.execute(
          sql`delete from tender_invitations where tender_id = ${id}`,
        );

        expect([seen.rowCount, removed.rowCount]).toEqual([1, 0]);
      });
    } finally {
      await setStatus('active');
    }
  });
});
