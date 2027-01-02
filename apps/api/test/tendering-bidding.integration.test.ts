import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvitationAnswerService } from '../src/modules/tendering/bidding/invitation-answer.service.js';
import { Browser, closeAuthApps } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';
import { issuedTender } from './support/tender-package.js';
import {
  draft,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  tendersUrl,
  type TenderWorld,
} from './support/tender-world.js';

/**
 * An invited company at its own routes, through real sessions (design `tender.md` 7.2): it reads
 * the tender it is invited to, and nothing it receives says who else was invited.
 */
let world: TenderWorld;
let gulf: string;
let desert: string;
let gulfUser: Browser;
let desertUser: Browser;
let gulfColleague: Browser;
let formerAdministrator: { readonly userId: string; readonly browser: Browser };
let uninvitedUser: Browser;
let tenderId: string;
let draftId: string;
let issuing: ReturnType<typeof issuedTender>;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  const people = seatsOn((text, values) => world.run(text, values), TENANT);
  const signedIn = async (organisationId: string, role = 'organisation_admin') => {
    const person = await people.guest(organisationId);
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [person.userId, role],
    );
    const browser = new Browser(world.app);
    await browser.signIn(person.subject);
    return { userId: person.userId, browser };
  };
  gulf = await people.organisation('Gulf Builders');
  desert = await people.organisation('Desert Contracting');
  gulfUser = (await signedIn(gulf)).browser;
  desertUser = (await signedIn(desert)).browser;
  gulfColleague = (await signedIn(gulf, 'hr_officer')).browser;
  formerAdministrator = await signedIn(gulf);
  uninvitedUser = (await signedIn(await people.organisation('Coast Works'))).browser;
  issuing = issuedTender(world);
  tenderId = await issuing.issued([gulf, desert]);
  draftId = await issuing.drafted([gulf]);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const MINE = '/api/v1/me/tender-invitations';
const bidding = (id: string) => `${tendersUrl()}/${id}/bidding`;

const mine = async (browser: Browser) => {
  const response = await browser.request('GET', MINE);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { tenderId: string; projectId: string }[] }>().data;
};

/** Everything that would tell one bidder about another. */
const saysNothingOfDesert = (body: string) => {
  expect(body).not.toContain('Desert');
  expect(body).not.toContain(desert);
};

describe('an invited company', () => {
  it('is told which tenders it is invited to', async () => {
    const response = await gulfUser.request('GET', MINE);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      data: [
        {
          invitationId: expect.any(String) as string,
          tenderId,
          projectId: PROJECT,
          ref: 'TND-TWR-0001',
          titleEn: expect.any(String) as string,
          titleAr: null,
          bidDeadline: '2031-03-15T08:00:00.000Z',
          status: 'invited',
        },
      ],
    });
    saysNothingOfDesert(response.body);
  });

  it('reads the package of that tender', async () => {
    const response = await gulfUser.request('GET', bidding(tenderId));

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      tender: {
        id: tenderId,
        ref: 'TND-TWR-0001',
        bidDeadline: '2031-03-15T08:00:00.000Z',
        bidValidityDays: 90,
      },
      invitation: { status: 'invited' },
      issues: [{ issueNo: 0, issuedAt: expect.any(String) as string }],
      criteria: [{ kind: 'technical', labelEn: 'Method', maxScore: 10, weightPct: 100 }],
      boqItems: [{ itemNo: '1', descriptionEn: 'Blockwork', uom: 'm2', quantity: '10' }],
    });
    saysNothingOfDesert(response.body);
    for (const hidden of ['minBidders', 'employerParticipantId', 'invitedBy', 'createdBy']) {
      expect(response.body).not.toContain(hidden);
    }
  });

  it('and the other invited company each read their own invitation only', async () => {
    const [one, other] = await Promise.all(
      [gulfUser, desertUser].map(async (browser) =>
        (await browser.request('GET', bidding(tenderId))).json<{ invitation: { id: string } }>(),
      ),
    );

    expect(one?.invitation.id).not.toBe(other?.invitation.id);
  });

  it('gets one answer for a tender it is not invited to, a draft and no tender at all', async () => {
    const answers = await Promise.all([
      uninvitedUser.request('GET', bidding(tenderId)),
      gulfUser.request('GET', bidding(draftId)),
      gulfUser.request('GET', bidding(randomUUID())),
    ]);

    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 404, 404]);
    const shapes = answers.map((answer) => {
      const { code, detail, title } = answer.json<Record<string, string>>();
      return JSON.stringify({ code, detail, title });
    });
    expect(new Set(shapes).size).toBe(1);
    expect(await mine(uninvitedUser)).toEqual([]);
  });

  it.each(['', '/invitations', '/package'])(
    'reaches nothing on the host’s route of the tender%s',
    async (part) => {
      const response = await gulfUser.request('GET', `${tendersUrl()}/${tenderId}${part}`);

      expect(response.statusCode).toBe(404);
      saysNothingOfDesert(response.body);
    },
  );

  it('reaches no other record of the project', async () => {
    for (const url of [tendersUrl(), `/api/v1/projects/${PROJECT}/drawings`]) {
      expect((await gulfUser.request('GET', url)).statusCode, url).toBe(404);
    }
  });

  it('is never shown a subcontract tender, even one issued with its company on it', async () => {
    const { runner } = world.members;
    const id = (await draft(runner, subcontract(runner))).json<{ id: string }>().id;
    // No route invites to a subcontract yet; the wall must hold when one does.
    await world.run(
      `insert into tender_invitations (tenant_id, project_id, tender_id, bidder_org_id, invited_by)
       values ($1, $2, $3, $4, $5)`,
      [TENANT, PROJECT, id, gulf, runner.userId],
    );
    await world.run(`update tenders set status = 'issued', issued_at = now() where id = $1`, [id]);

    expect((await mine(gulfUser)).map((row) => row.tenderId)).toEqual([tenderId]);
    expect((await gulfUser.request('GET', bidding(id))).statusCode).toBe(404);
  });

  it('loses the tender when its invitation closes', async () => {
    const set = (status: string) =>
      world.run(`update tender_invitations set status = $1 where bidder_org_id = $2`, [
        status,
        desert,
      ]);
    await set('withdrawn_by_runner');

    expect((await desertUser.request('GET', bidding(tenderId))).statusCode).toBe(404);
    expect(await mine(desertUser)).toEqual([]);
    await set('invited');
  });
});

describe('an invited company answers its invitation', () => {
  const answer = (browser: Browser, id: string, word: 'acknowledge' | 'decline') =>
    browser.csrf('POST', `${tendersUrl()}/${id}/invitation/${word}`);
  const audited = (recordId: string) =>
    world.run<{ action: string }>(
      `select action from audit_event where record_id = $1 and action <> 'tender.invited'`,
      [recordId],
    );
  const answered = (response: Awaited<ReturnType<typeof answer>>) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ id: string; status: string; respondedAt: string }>();
  };
  const refused = (response: Awaited<ReturnType<typeof answer>>) => [
    response.statusCode,
    response.json<{ code: string }>().code,
  ];
  let open: string;

  beforeAll(async () => {
    open = await issuing.issued([gulf, desert]);
  });

  it('acknowledges it, once and on record, and says so when asked again', async () => {
    const first = answered(await answer(gulfUser, open, 'acknowledge'));
    const again = answered(await answer(gulfUser, open, 'acknowledge'));

    expect(first.status).toBe('acknowledged');
    expect(again).toEqual(first);
    expect(await audited(first.id)).toEqual([{ action: 'tender.invitation_acknowledged' }]);
    const read = await gulfUser.request('GET', bidding(open));
    expect(read.json()).toMatchObject({ invitation: { status: 'acknowledged' } });
    const other = await desertUser.request('GET', bidding(open));
    expect(other.json()).toMatchObject({ invitation: { status: 'invited' } });
  });

  it('leaves the answer to the company’s administrator; a colleague still reads', async () => {
    const asked = await issuing.issued([gulf]);

    for (const word of ['acknowledge', 'decline'] as const) {
      expect(refused(await answer(gulfColleague, asked, word))).toEqual([403, 'FORBIDDEN']);
    }

    const read = await gulfColleague.request('GET', bidding(asked));
    expect(read.json()).toMatchObject({ invitation: { status: 'invited' } });
    const { id } = read.json<{ invitation: { id: string } }>().invitation;
    expect(await audited(id)).toEqual([]);
    answered(await answer(gulfUser, asked, 'acknowledge'));
    // Nor is the answer on record repeated to somebody who could not have given it.
    expect(refused(await answer(gulfColleague, asked, 'acknowledge'))).toEqual([403, 'FORBIDDEN']);
  });

  /**
   * Sign-in refuses an ended seat before the route, so the service is asked directly: a seat can
   * end between that check and the transaction.
   */
  it.each([
    ['inactive', `status = 'inactive'`],
    ['removed', 'deleted_at = now()'],
  ])('gives an administrator whose seat is %s no say', async (_, ended) => {
    const asked = await issuing.issued([gulf]);
    const seat = (change: string) =>
      world.run(`update memberships set ${change} where user_id = $1`, [
        formerAdministrator.userId,
      ]);
    await seat(ended);
    const scope = { tenantId: TENANT, projectId: PROJECT, tenderId: asked, partyOrgId: gulf };
    const service = world.app.app.get(InvitationAnswerService);

    await expect(service.answer(scope, formerAdministrator.userId, 'declined')).rejects.toThrow(
      /administrator/,
    );

    await seat(`status = 'active', deleted_at = null`);
    const read = await gulfUser.request('GET', bidding(asked));
    expect(read.json()).toMatchObject({ invitation: { status: 'invited' } });
  });

  it('takes one of two opposite answers given at once', async () => {
    const asked = await issuing.issued([gulf]);
    const read = await gulfUser.request('GET', bidding(asked));
    const { id } = read.json<{ invitation: { id: string } }>().invitation;
    const holder = await world.fixture.adminPool.connect();
    const waiting = async () => {
      const [row] = await world.run<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return row?.n;
    };
    const both: ReturnType<typeof answer>[] = [];
    try {
      await holder.query('begin');
      await holder.query('select 1 from tender_invitations where id = $1 for update', [id]);
      both.push(Promise.resolve(answer(gulfUser, asked, 'acknowledge')));
      await expect.poll(waiting).toBe(1);
      both.push(Promise.resolve(answer(gulfUser, asked, 'decline')));
      await expect.poll(waiting).toBe(2);
      await holder.query('commit');
    } finally {
      holder.release();
    }

    const [acknowledged, declined] = await Promise.all(both);

    expect(answered(acknowledged as Awaited<ReturnType<typeof answer>>).status).toBe(
      'acknowledged',
    );
    expect(refused(declined as Awaited<ReturnType<typeof answer>>)).toEqual([
      422,
      'INVITATION_ALREADY_ANSWERED',
    ]);
    expect(await audited(id)).toEqual([{ action: 'tender.invitation_acknowledged' }]);
  });

  it('does not take the other answer afterwards', async () => {
    const response = await answer(gulfUser, open, 'decline');

    expect(refused(response)).toEqual([422, 'INVITATION_ALREADY_ANSWERED']);
  });

  it('declines it, and then no longer reads the tender', async () => {
    const declined = answered(await answer(desertUser, open, 'decline'));

    expect(declined.status).toBe('declined');
    expect(await audited(declined.id)).toEqual([{ action: 'tender.invitation_declined' }]);
    expect((await desertUser.request('GET', bidding(open))).statusCode).toBe(404);
    expect((await mine(desertUser)).map((row) => row.tenderId)).not.toContain(open);
    expect((await answer(desertUser, open, 'acknowledge')).statusCode).toBe(404);
    // The same answer again is told what is on record, and records nothing more.
    expect(answered(await answer(desertUser, open, 'decline'))).toEqual(declined);
    expect(await audited(declined.id)).toEqual([{ action: 'tender.invitation_declined' }]);
  });

  it('cannot answer after the deadline', async () => {
    const late = await issuing.issued([gulf]);
    // An issued tender does not change (a trigger), so the clock is moved past it this way.
    await world.run(`begin; set local session_replication_role = replica;
      update tenders set bid_deadline = now() - interval '1 second' where id = '${late}'; commit`);

    const response = await answer(gulfUser, late, 'acknowledge');

    expect(refused(response)).toEqual([422, 'BID_DEADLINE_PASSED']);
  });

  it('is the only one who can: nobody else has an invitation to answer', async () => {
    const strangers = [
      uninvitedUser,
      world.members.consultant.browser,
      world.members.developer.browser,
      world.members.runner.browser,
    ];
    for (const browser of strangers) {
      expect((await answer(browser, open, 'acknowledge')).statusCode).toBe(404);
    }
    expect((await answer(gulfUser, draftId, 'acknowledge')).statusCode).toBe(404);
    expect((await answer(new Browser(world.app), open, 'decline')).statusCode).toBe(401);
  });
});

describe('the bidder routes', () => {
  it.each(['consultant', 'developer', 'runner'] as const)(
    'show the %s, who is not a bidder, no tender',
    async (key) => {
      const { browser } = world.members[key];

      expect(await mine(browser)).toEqual([]);
      expect((await browser.request('GET', bidding(tenderId))).statusCode).toBe(404);
    },
  );

  it.each([MINE, 'bidding'])('ask for a sign-in: %s', async (route) => {
    const url = route === MINE ? MINE : bidding(tenderId);

    const response = await new Browser(world.app).request('GET', url);

    expect(response.statusCode).toBe(401);
  });
});
