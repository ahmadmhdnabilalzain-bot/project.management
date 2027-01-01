import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, closeAuthApps } from './support/auth-session-harness.js';
import {
  draft,
  type Member,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** The header of a subcontract tender, over HTTP through real sessions (tender slice S-1). */
let world: TenderWorld;
let runner: Member;

beforeAll(async () => {
  world = await provisionTenderWorld();
  runner = world.members.runner;
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const one = (id: string) => `${tendersUrl()}/${id}`;

async function drafted(member: Member = runner, titleEn?: string): Promise<string> {
  const response = await draft(member, subcontract(member, titleEn));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

const patch = (member: Member, id: string, body: object, ifMatch?: string) =>
  member.browser.request(
    'PATCH',
    one(id),
    writeHeaders(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    undefined,
    body,
  );

const setStage = async (stage: string) => {
  await world.run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select tenant_id, id, stage, $2, 'guard_met', 'Test', 'contract', gen_random_uuid()
       from projects where id = $1`,
    [PROJECT, stage],
  );
};

describe('the main contractor that runs a tender', () => {
  it('drafts, reads and changes its own, and the change is audited', async () => {
    const created = await draft(runner, { ...subcontract(runner), scopeLabel: 'Facade' });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();

    const read = await runner.browser.request('GET', one(id));
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toMatchObject({ kind: 'subcontract', status: 'draft', rowVersion: 1 });

    const changed = await patch(runner, id, { titleAr: 'أعمال الواجهات' }, '"1"');
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ titleEn: 'Facade works', rowVersion: 2 });

    const audit = await world.run<{ action: string }>(
      `select action from audit_event where record_id = $1 order by action`,
      [id],
    );
    expect(audit.map(({ action }) => action)).toEqual(['tender.draft_changed', 'tender.drafted']);
    const party = await world.run<{ participant_id: string; role: string }>(
      `select participant_id, role from tender_party where tender_id = $1 order by role`,
      [id],
    );
    expect(party).toEqual([
      { participant_id: runner.participantId, role: 'employer' },
      { participant_id: runner.participantId, role: 'runner' },
    ]);
  });

  it('gets the stored answer for a repeated key and creates one tender', async () => {
    const key = randomUUID();
    const first = await draft(runner, subcontract(runner, 'Lifts'), key);
    const second = await draft(runner, subcontract(runner, 'Lifts'), key);

    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    expect(await world.run(`select id from tenders where title_en = 'Lifts'`)).toHaveLength(1);
  });

  it('pages through its tenders to the end', async () => {
    await drafted(runner, 'Page one');
    await drafted(runner, 'Page two');
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await runner.browser.request(
        'GET',
        `${tendersUrl()}?limit=1${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      expect(page.statusCode, page.body).toBe(200);
      const body = page.json<{ data: { id: string }[]; page: { nextCursor: string | null } }>();
      seen.push(...body.data.map(({ id }) => id));
      cursor = body.page.nextCursor;
      expect(seen.length).toBeLessThan(50);
    } while (cursor !== null);

    const all = await world.run(`select id from tenders`);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(all.length);
  });

  it('is refused an amount, a stale version, a missing version and an empty title', async () => {
    const money = await draft(runner, subcontract(runner, 'Facade for AED 2,000,000'));
    expect(money.statusCode, money.body).toBe(422);
    expect(money.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });

    const id = await drafted();
    expect((await patch(runner, id, { titleEn: 'New' })).statusCode).toBe(428);
    expect((await patch(runner, id, { titleEn: 'New' }, '"7"')).statusCode).toBe(409);
    expect((await patch(runner, id, { titleEn: null }, '"1"')).statusCode).toBe(400);
  });

  it.each(['titleEn', 'titleAr', 'scopeLabel'])('cannot put an amount into %s', async (field) => {
    const id = await drafted();

    const changed = await patch(runner, id, { [field]: 'Cladding AED 2,000,000' }, '"1"');

    expect(changed.statusCode, changed.body).toBe(422);
    expect(changed.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it.each([
    ['another company’s main contract', () => world.members.otherContractor.contractId],
    ['an unknown contract', () => randomUUID()],
  ])('cannot draft under %s', async (_label, contractId) => {
    const response = await draft(runner, {
      ...subcontract(runner),
      parentContractId: contractId(),
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('allocates no number and raises no event, so nothing elsewhere moves', async () => {
    const count = async () =>
      world.run(
        `select (select count(*) from record_number_counter) as numbers,
                (select count(*) from outbox_event) as events`,
      );
    const before = await count();

    await drafted(runner, 'Silent');

    expect(await count()).toEqual(before);
  });
});

/** What a response says, without the parts that differ between any two requests. */
const answer = (response: { statusCode: number; json: () => unknown }) => {
  const {
    instance: _instance,
    requestId: _requestId,
    traceId: _traceId,
    ...body
  } = response.json() as Record<string, unknown>;
  return { status: response.statusCode, body };
};

describe.each(['developer', 'pmc', 'consultant', 'otherContractor'] as const)(
  'the %s, which is not on the tender',
  (key) => {
    it('gets the 404 of an unknown id on read and on change, and lists nothing', async () => {
      const id = await drafted();
      const outsider = world.members[key];
      const unknown = randomUUID();

      const read = await outsider.browser.request('GET', one(id));
      expect(read.statusCode).toBe(404);
      expect(answer(read)).toEqual(answer(await outsider.browser.request('GET', one(unknown))));

      const changed = await patch(outsider, id, { titleEn: 'Mine' }, '"1"');
      expect(changed.statusCode).toBe(404);
      expect(answer(changed)).toEqual(
        answer(await patch(outsider, unknown, { titleEn: 'Mine' }, '"1"')),
      );

      const list = await outsider.browser.request('GET', tendersUrl());
      // Each may list the tenders it is on; a subcontract tender of another company is none.
      expect(list.statusCode).toBe(200);
      expect(list.json()).toMatchObject({ data: [] });
    });
  },
);

describe.each(['tenant_admin', 'read_only_auditor'])(
  'the host company’s %s, which is not on the tender',
  (roleKey) => {
    it('gets the 404 of an unknown id on read and on change', async () => {
      const id = await drafted();
      // The client owns the installation, and its member holds the company role over all of it.
      const { userId, organisationId, subject } = world.members.developer;
      await world.run(`update organisations set tenant_owned = true where id = $1`, [
        organisationId,
      ]);
      await world.run(
        `insert into organisation_member_roles (tenant_id, membership_id, role_key)
         select tenant_id, id, $3 from memberships where user_id = $1 and organisation_id = $2`,
        [userId, organisationId, roleKey],
      );
      const browser = new Browser(world.app);
      await browser.signIn(subject);
      const holder: Member = { ...world.members.developer, browser };
      const unknown = randomUUID();

      const read = await holder.browser.request('GET', one(id));
      expect(read.statusCode).toBe(404);
      expect(answer(read)).toEqual(answer(await holder.browser.request('GET', one(unknown))));
      const changed = await patch(holder, id, { titleEn: 'Mine' }, '"1"');
      expect(changed.statusCode).toBe(404);
      expect(answer(changed)).toEqual(
        answer(await patch(holder, unknown, { titleEn: 'Mine' }, '"1"')),
      );
      // The seat of the developer lets it list its own tenders; the company role adds none.
      expect((await holder.browser.request('GET', tendersUrl())).json()).toMatchObject({
        data: [],
      });
    });
  },
);

describe('what is kept about a tender', () => {
  it('puts neither its title nor its scope in a log line or an audit entry', async () => {
    const words = ['Quartzite cladding', 'Podium levels', 'Basalt screens'] as const;
    const created = await draft(runner, {
      ...subcontract(runner, words[0]),
      scopeLabel: words[1],
    });
    const { id } = created.json<{ id: string }>();
    expect((await patch(runner, id, { titleEn: words[2] }, '"1"')).statusCode).toBe(200);

    const entries = await world.run(
      `select row_to_json(a)::text as entry from audit_event a where record_id = $1`,
      [id],
    );
    const kept = JSON.stringify(entries) + world.logLines.join('');
    expect(kept).toContain(id);
    for (const word of words) expect(kept).not.toContain(word);
  });
});

describe('who may draft', () => {
  it.each(['developer', 'pmc', 'consultant'] as const)('refuses the %s', async (key) => {
    const member = world.members[key];
    const response = await draft(member, {
      ...subcontract(runner),
      parentContractId: runner.contractId,
    });

    expect(response.statusCode, response.body).toBe(403);
  });
});

describe('a stored answer to a drafted tender', () => {
  it('is not replayed once the caller has lost the role that may draft', async () => {
    const member = world.members.otherContractor;
    const key = randomUUID();
    const body = subcontract(member, 'Replayed');
    expect((await draft(member, body, key)).statusCode).toBe(201);
    const role = (roleKey: string) =>
      world.run(
        `update project_member_roles r set role_key = $2
           from project_members m
          where m.id = r.project_member_id and m.participant_id = $1`,
        [member.participantId, roleKey],
      );

    await role('tender_employer_representative');
    try {
      const replay = await draft(member, body, key);

      expect(replay.statusCode, replay.body).toBe(403);
      expect(replay.headers['idempotent-replayed']).toBeUndefined();
    } finally {
      await role('subcontract_tender_runner');
    }
  });
});

describe('a participant whose standing changes', () => {
  it('reads but no longer writes while suspended, and reaches nothing once removed', async () => {
    const member = world.members.otherContractor;
    const id = await drafted(member, 'Standing');
    const set = (status: string) =>
      world.run(`update participants set status = $2 where id = $1`, [
        member.participantId,
        status,
      ]);

    await set('suspended');
    expect((await member.browser.request('GET', one(id))).statusCode).toBe(200);
    const refused = await patch(member, id, { titleEn: 'No' }, '"1"');
    expect(refused.statusCode, refused.body).toBe(403);

    await set('removed');
    expect((await member.browser.request('GET', one(id))).statusCode).toBe(404);
    await set('active');
  });
});

describe('the project stage', () => {
  // Last: the stage only moves forward.
  it('keeps tender writes closed at handover', async () => {
    const id = await drafted();
    await setStage('handover');

    const created = await draft(runner, subcontract(runner));
    const changed = await patch(runner, id, { titleEn: 'Late' }, '"1"');

    for (const response of [created, changed]) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
    }
    expect((await runner.browser.request('GET', one(id))).statusCode).toBe(200);
  });
});
