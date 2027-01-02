import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser } from './support/auth-session-harness.js';
import {
  activity,
  BASE,
  fixture,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  signedInAs,
  startProgrammeApp,
  stopProgrammeApp,
  TENANT,
} from './support/programme-app.js';
import { type Person, seatsOn } from './support/seats.js';

/** Another main contractor takes a programme over once its owner is no longer one. */
const BY_CLIENT = `${BASE}/owner`;
const BY_HOST = `${BASE}/host-owner`;
const ACTIVITY = randomUUID();

let hostAdmin: Person;

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

const remove = (participantId: string, deletedAt: string | null) =>
  run(`update participants set deleted_at = $2 where id = $1`, [participantId, deletedAt]);

const name = (browser: Browser, url: string, ownerOrgId: string, ifMatch: number) =>
  send(browser, url, { ownerOrgId }, { ifMatch });

beforeAll(async () => {
  await startProgrammeApp();
  // A person of the host company who administers it and sits on no seat of this project.
  const other = randomUUID();
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Office', 'OFF')`, [
    other,
    TENANT,
  ]);
  hostAdmin = await seatsOn(run, TENANT).seat(other);
  await run(`update organisations set tenant_owned = true where id = $1`, [
    hostAdmin.organisationId,
  ]);
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, 'tenant_admin' from memberships where user_id = $1`,
    [hostAdmin.userId],
  );
  const main = await signedIn('main');
  await send(main, BASE, { projectStart: '2027-01-04' });
  const calendarId = (await read(main)).calendars[0]?.id ?? '';
  const added = await send(
    main,
    `${BASE}/changes`,
    { upsertActivities: [activity(ACTIVITY, 'A10', calendarId)] },
    { ifMatch: 1 },
  );
  expect(added.statusCode, added.body).toBe(200);
});
afterAll(stopProgrammeApp);

describe('a change of the owner of a programme', () => {
  const version = async () => (await read(await signedIn('developer'))).rowVersion;

  it('is refused while the owner is still a main contractor of the project', async () => {
    const byClient = await name(
      await signedIn('developer'),
      BY_CLIENT,
      people.secondMain.organisationId,
      await version(),
    );
    const byHost = await name(
      await signedInAs(hostAdmin),
      BY_HOST,
      people.secondMain.organisationId,
      await version(),
    );
    expect([codeOf(byClient), codeOf(byHost)]).toEqual([
      'PROGRAMME_OWNER_STANDS',
      'PROGRAMME_OWNER_STANDS',
    ]);
  });

  it.each(['main', 'secondMain', 'consultant', 'otherContractor', 'outsider'] as const)(
    'is not for the %s to make, by either way',
    async (party) => {
      const browser = await signedIn(party);
      const at = await version();
      for (const url of [BY_CLIENT, BY_HOST]) {
        const answer = await name(browser, url, people.secondMain.organisationId, at);
        expect([403, 404], `${url} ${answer.body}`).toContain(answer.statusCode);
      }
    },
  );

  it('is not open to the client through the host’s way', async () => {
    const answer = await name(
      await signedIn('developer'),
      BY_HOST,
      people.secondMain.organisationId,
      await version(),
    );
    expect([403, 404]).toContain(answer.statusCode);
  });

  it('is not for a person of the host who only reads', async () => {
    const holds = (role: string) =>
      run(
        `update organisation_member_roles set role_key = $2
          where membership_id in (select id from memberships where user_id = $1)`,
        [hostAdmin.userId, role],
      );
    await holds('read_only_auditor');
    try {
      const answer = await name(
        await signedInAs(hostAdmin),
        BY_HOST,
        people.secondMain.organisationId,
        await version(),
      );
      expect(answer.statusCode, answer.body).toBe(403);
    } finally {
      await holds('tenant_admin');
    }
  });

  it('hands the programme over, keeping what it holds, and is audited', async () => {
    const developer = await signedIn('developer');
    const before = await read(developer);
    await remove(people.main.participantId, '2027-01-01T00:00:00Z');
    try {
      const notAContractor = await name(
        developer,
        BY_CLIENT,
        people.consultant.organisationId,
        before.rowVersion,
      );
      expect(codeOf(notAContractor)).toBe('REFERENCE_INVALID');
      const stale = await name(
        developer,
        BY_CLIENT,
        people.secondMain.organisationId,
        before.rowVersion - 1,
      );
      expect(stale.statusCode, stale.body).toBe(409);

      const handed = await name(
        developer,
        BY_CLIENT,
        people.secondMain.organisationId,
        before.rowVersion,
      );
      expect(handed.statusCode, handed.body).toBe(200);
    } finally {
      await remove(people.main.participantId, null);
    }
    const second = await signedIn('secondMain');
    const after = await read(second);
    expect(after).toEqual({ ...before, rowVersion: before.rowVersion + 1 });
    const change = await send(
      second,
      `${BASE}/changes`,
      { removeActivityIds: [ACTIVITY] },
      { ifMatch: after.rowVersion },
    );
    expect(change.statusCode, change.body).toBe(200);
    // The former owner, were it back as a main contractor, is one that does not own it.
    expect(await read(await signedIn('main'))).toMatchObject({
      isOwnCompanyView: true,
      activities: [],
    });

    // The audit keeps hashes of the values, so what is read back is the event itself.
    const audit = await fixture.adminPool.query(
      `select actor_id, record_type, record_id from audit_event where action = $1`,
      ['programme.owner_changed'],
    );
    expect(audit.rows).toEqual([
      { actor_id: people.developer.userId, record_type: 'programme', record_id: PROJECT },
    ]);
  });

  it('is open to the host’s administrator', async () => {
    const at = await version();
    await remove(people.secondMain.participantId, '2027-01-01T00:00:00Z');
    try {
      const handed = await name(
        await signedInAs(hostAdmin),
        BY_HOST,
        people.main.organisationId,
        at,
      );
      expect(handed.statusCode, handed.body).toBe(200);
    } finally {
      await remove(people.secondMain.participantId, null);
    }
    expect((await read(await signedIn('main'))).rowVersion).toBe(at + 1);
  });
});

describe('changes of the owner that meet each other', () => {
  /** Runs `work` while the programme has no owner among the main contractors. */
  const withoutOwner = async (work: () => Promise<void>): Promise<void> => {
    await remove(people.main.participantId, '2027-01-01T00:00:00Z');
    try {
      await work();
    } finally {
      await remove(people.main.participantId, null);
      await run(`update programme set owner_org_id = $1`, [people.main.organisationId]);
    }
  };

  it('lets one of two written against the same version through', async () => {
    const developer = await signedIn('developer');
    const at = (await read(developer)).rowVersion;
    await withoutOwner(async () => {
      const holder = await fixture.adminPool.connect();
      await holder.query('begin');
      await holder.query('select 1 from programme where project_id = $1 for update', [PROJECT]);
      const both = [1, 2].map(() =>
        name(developer, BY_CLIENT, people.secondMain.organisationId, at),
      );
      await vi.waitFor(async () => {
        const blocked = await run(
          `select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
          [],
        );
        expect(blocked.rows).toEqual([{ n: 2 }]);
      });
      await holder.query('commit');
      holder.release();

      const answers = await Promise.all(both);

      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409]);
    });
  });

  it('does not answer a request for another version with the first receipt', async () => {
    const developer = await signedIn('developer');
    const at = (await read(developer)).rowVersion;
    const key = randomUUID();
    const ask = (ifMatch: number) =>
      send(
        developer,
        BY_CLIENT,
        { ownerOrgId: people.secondMain.organisationId },
        { ifMatch, key },
      );
    await withoutOwner(async () => {
      expect((await ask(at)).statusCode).toBe(200);

      expect(codeOf(await ask(at + 1))).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });
});
