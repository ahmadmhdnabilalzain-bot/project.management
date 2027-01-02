import type { Participation } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  admin,
  host,
  hostCompany,
  secondClient,
  builder,
  get,
  post,
  made,
  invited,
  participantsOf,
  appoint,
  project,
  suspension,
  reinstatement,
  listedAs,
  statusOf,
  auditOf,
  eventsOf,
  toldTo,
  openInstallation,
  closeInstallation,
} from './support/participant-standing-fixture.js';

/** Suspending a company on a project and taking it back, through signed-in sessions. */
beforeAll(openInstallation);
afterAll(closeInstallation);

describe('suspending a company and taking it back', () => {
  let tower: Awaited<ReturnType<typeof project>>;
  const reason = 'Insurance lapsed on 1 January';

  beforeAll(async () => {
    tower = await project();
  });

  it('suspends with a reason, audits it, and shows it to the host and to that company', async () => {
    const { participantId, administrator } = tower.contractor;

    const done = await made<Participation>(host, suspension(tower.id, participantId), {
      reason: `  ${reason}  `,
    });

    expect(done).toMatchObject({ status: 'suspended', statusReason: reason });
    expect(await listedAs(host, tower.id, participantId)).toMatchObject({ statusReason: reason });
    expect(await listedAs(administrator, tower.id, participantId)).toMatchObject({
      statusReason: reason,
    });
    expect(await auditOf(participantId)).toEqual(['participant.suspended']);
    expect(await toldTo(builder.id, 'tenancy.company_suspended')).toEqual([administrator.userId]);
  });

  it('then lets that company read and change nothing', async () => {
    const { administrator, participantId } = tower.contractor;
    const members = `${participantsOf(tower.id)}/${participantId}/members`;

    const read = await get(administrator, participantsOf(tower.id));
    const write = await post(administrator, members, {
      userId: administrator.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });

    expect(read.statusCode, read.body).toBe(200);
    expect(write.statusCode, write.body).toBe(403);
  });

  it('takes it back with its own reason, and tells the company and the rest of the system', async () => {
    const { participantId, administrator } = tower.contractor;
    const activations = (await eventsOf(participantId)).filter(
      (type) => type === 'participant.activated.v1',
    ).length;

    const done = await made<Participation>(host, reinstatement(tower.id, participantId), {
      reason: 'Policy renewed',
    });

    expect(done).toMatchObject({ status: 'active', statusReason: 'Policy renewed' });
    expect(await auditOf(participantId)).toEqual([
      'participant.suspended',
      'participant.reinstated',
    ]);
    expect(await toldTo(builder.id, 'tenancy.company_reinstated')).toEqual([administrator.userId]);
    // What a company missed while suspended is given to it by the consumers of its activation.
    const types = await eventsOf(participantId);
    expect(types.filter((type) => type === 'participant.activated.v1')).toHaveLength(
      activations + 1,
    );
  });
});

describe('what suspending refuses', () => {
  let tower: Awaited<ReturnType<typeof project>>;

  beforeAll(async () => {
    tower = await project();
  });

  const reason = { reason: 'Because' };

  it('anybody but the host administrator, changing nothing', async () => {
    const colleague = await invited(host, hostCompany, 'organisation_admin');
    const { participantId } = tower.contractor;

    const answers = [
      await post(colleague, suspension(tower.id, participantId), reason),
      await post(tower.owner.administrator, suspension(tower.id, participantId), reason),
      await post(tower.contractor.administrator, suspension(tower.id, participantId), reason),
      await post(tower.contractor.administrator, reinstatement(tower.id, participantId), reason),
    ];

    // A host colleague without the host's role is not even shown the register.
    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 403, 403, 403]);
    expect(await statusOf(participantId)).toBe('active');
  });

  it('the host company itself', async () => {
    const response = await post(host, suspension(tower.id, tower.hostParticipant), reason);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'HOST_COMPANY_STAYS' });
    expect(await statusOf(tower.hostParticipant)).toBe('active');
  });

  // Not only the appointment that hosts the project: the host company in any other part too.
  it('the host company under a second appointment', async () => {
    await admin.query(
      `update organisations set party_types = party_types || '{pmc}' where id = $1`,
      [hostCompany],
    );
    const second = await made<Participation>(host, participantsOf(tower.id), {
      organisationId: hostCompany,
      partyType: 'pmc',
    });

    const response = await post(host, suspension(tower.id, second.participantId), reason);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'HOST_COMPANY_STAYS' });
    expect(await statusOf(second.participantId)).toBe('active');
  });

  it('the last client company, until another one is on the project', async () => {
    const { participantId } = tower.owner;

    const alone = await post(host, suspension(tower.id, participantId), reason);
    expect(alone.statusCode, alone.body).toBe(409);
    expect(alone.json()).toMatchObject({ code: 'LAST_CLIENT_COMPANY' });
    expect(await statusOf(participantId)).toBe('active');

    const { participantId: secondId } = await appoint(tower.id, secondClient, 'developer');
    await made(host, suspension(tower.id, participantId), reason);
    expect(await statusOf(participantId)).toBe('suspended');

    // A suspended client does not stand in either.
    const other = await listedAs(host, tower.id, secondId);
    const last = await post(host, suspension(tower.id, other?.participantId ?? ''), reason);
    expect(last.statusCode, last.body).toBe(409);
  });

  it('what is not active to suspend, and not suspended to take back', async () => {
    const { participantId } = tower.contractor;

    const early = await post(host, reinstatement(tower.id, participantId), reason);
    await made(host, suspension(tower.id, participantId), reason);
    const twice = await post(host, suspension(tower.id, participantId), reason);

    expect([early.statusCode, twice.statusCode]).toEqual([409, 409]);
    expect(await auditOf(participantId)).toEqual(['participant.suspended']);
  });

  it.each([
    ['none', {}],
    ['blank', { reason: '   ' }],
    ['too long', { reason: 'x'.repeat(501) }],
  ])('a reason that is %s', async (_what, body) => {
    const response = await post(host, suspension(tower.id, tower.contractor.participantId), body);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('an appointment named under another project', async () => {
    const other = await project();

    const response = await post(host, suspension(other.id, tower.contractor.participantId), reason);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('two client companies at the same moment: one of them stays', async () => {
    const race = await project();
    const other = await appoint(race.id, secondClient, 'developer');

    const answers = await Promise.all(
      [race.owner, other].map(({ participantId }) =>
        post(host, suspension(race.id, participantId), reason),
      ),
    );

    expect(answers.map((answer) => answer.statusCode).sort((a, b) => a - b)).toEqual([201, 409]);
  });
});
