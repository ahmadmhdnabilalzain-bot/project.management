import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayRunStore } from '../src/modules/payroll/index.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { blockedLine, calculation, linesFor, MONTH, payLine } from './support/pay-run-fixture.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * A company's pay run through real sign-ins (design payroll.md sections 1 and 9): the company's own
 * payroll people read it and take its steps, a second person approves, and no other company, the
 * host included, learns that it exists.
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();

const run = <Row extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.adminPool.query<Row>(text, values);

interface Member {
  readonly person: Person;
  readonly browser: Browser;
}

const grant = (userId: string, role: string) =>
  run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );

/** A person of a new company, or a colleague of `of`, holding `roles` in the company, signed in. */
async function member(roles: string[], of?: Member): Promise<Member> {
  const person =
    of === undefined
      ? await people.seat(PROJECT)
      : await people.colleague(PROJECT, of.person, 'site_engineer');
  for (const role of roles) await grant(person.userId, role);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

interface Company {
  readonly org: string;
  readonly hr: Member;
  readonly finance: Member;
  readonly workers: { workerId: string }[];
}

async function company(names: readonly string[]): Promise<Company> {
  const hr = await member(['contractor_hr']);
  const org = hr.person.organisationId;
  const finance = await member(['finance_manager'], hr);
  const workers: { workerId: string }[] = [];
  for (const name of names) {
    const { rows } = await run<{ id: string }>(
      `insert into worker (tenant_id, owner_org_id, employer_org_id, full_name)
       values ($1, $2, $2, $3) returning id`,
      [TENANT, org, name],
    );
    workers.push({ workerId: rows[0]?.id ?? '' });
  }
  return { org, hr, finance, workers };
}

/** What the calculation slice will do: keep the month's figures for the company. */
async function calculated(of: Company, line = payLine(), actor = of.hr): Promise<void> {
  const store = new PayRunStore(app.app.get(ColumnEncryption), new AuditWriter());
  await database.withScope({ tenantId: TENANT, partyOrgId: of.org }, (tx) =>
    store.save(
      tx,
      { tenantId: TENANT, ownerOrgId: of.org, actorUserId: actor.person.userId },
      calculation(linesFor(of.workers, line)),
    ),
  );
}

const url = (org: string, rest = '') => `/api/v1/organisations/${org}/pay-runs/${MONTH}${rest}`;

const get = (who: Member, org: string, query = '') => who.browser.request('GET', url(org, query));

const step = (who: Member, org: string, verb: string, version: number, body?: object) =>
  who.browser.request(
    'POST',
    url(org, `/${verb}`),
    { 'x-pm-csrf': '1', origin: ORIGIN, 'if-match': `"${String(version)}"` },
    undefined,
    body,
  );

interface Run {
  status: string;
  rowVersion: number;
  returnReason: string | null;
  lineCount: number;
  actions: Record<string, boolean>;
  lines: { fullName: string; figures: { netFils: number | null; blockers: string[] } | null }[];
  page: { nextCursor: string | null };
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  const keys = {
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
  };
  app = await startAuthApp(keys, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('reading a pay run', () => {
  it('shows the company its lines by page, and records that they were read', async () => {
    const own = await company(['Amal', 'Bilal']);
    await calculated(own);

    const first = (await get(own.hr, own.org, '?limit=1')).json<Run>();
    const second = (
      await get(own.finance, own.org, `?limit=1&cursor=${first.page.nextCursor ?? ''}`)
    ).json<Run>();

    expect([first.lineCount, first.status]).toEqual([2, 'calculated']);
    expect([...first.lines, ...second.lines].map((line) => line.fullName).sort()).toEqual([
      'Amal',
      'Bilal',
    ]);
    expect(first.lines[0]?.figures?.netFils).toBe(payLine().netFils);
    expect(second.page.nextCursor).toBeNull();
    const audit = await run<{ actions: number }>(
      `select count(*)::int as actions from audit_event
        where action = 'pay_run.read' and actor_id::text = any($1)`,
      [[own.hr.person.userId, own.finance.person.userId]],
    );
    expect(audit.rows[0]?.actions).toBe(2);
  });

  it('answers 404 to another company, its own payroll people included', async () => {
    const own = await company(['Amal']);
    const other = await company(['Bilal']);
    await calculated(own);

    for (const who of [other.hr, other.finance]) {
      expect((await get(who, own.org)).statusCode).toBe(404);
      expect((await step(who, own.org, 'approve', 1)).statusCode).toBe(404);
    }
    // Its own path holds no run of the other company's month.
    expect((await get(other.hr, other.org)).statusCode).toBe(404);
  });

  it('refuses a member without a pay role, an administrator included', async () => {
    const own = await company(['Amal']);
    await calculated(own);
    const administrator = await member(['organisation_admin'], own.hr);
    const colleague = await member([], own.hr);

    for (const who of [administrator, colleague]) {
      expect([403, 404]).toContain((await get(who, own.org)).statusCode);
    }
  });
});

describe('the steps of a pay run', () => {
  it('goes from HR to finance, back with a reason, and to approval', async () => {
    const own = await company(['Amal']);
    await calculated(own);

    const submitted = (await step(own.hr, own.org, 'submit', 1)).json<Run>();
    const returned = (
      await step(own.finance, own.org, 'return', submitted.rowVersion, { reason: 'Check days' })
    ).json<Run>();
    const again = (await step(own.hr, own.org, 'submit', returned.rowVersion)).json<Run>();
    const waiting = (await get(own.finance, own.org)).json<Run>();
    const approved = (await step(own.finance, own.org, 'approve', again.rowVersion)).json<Run>();

    expect([submitted.status, returned.status, returned.returnReason]).toEqual([
      'in_review',
      'calculated',
      'Check days',
    ]);
    expect(again.returnReason).toBeNull();
    expect(waiting.actions).toEqual({ submit: false, approve: true, return: true });
    expect(approved.status).toBe('approved');
    const reasons = await run<{ found: number }>(
      `select count(*)::int as found from audit_event where audit_event::text like '%Check days%'`,
    );
    expect(reasons.rows[0]?.found).toBe(0);
  });

  it('asks a second person, even of someone who holds both roles', async () => {
    const own = await company(['Amal']);
    const both = await member(['contractor_hr', 'finance_manager'], own.hr);
    await calculated(own);
    const submission = await step(both, own.org, 'submit', 1);
    const submitted = submission.json<Run>();

    expect(submission.statusCode).toBe(200);
    const refused = await step(both, own.org, 'approve', submitted.rowVersion);

    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
      422,
      'PAY_RUN_SECOND_PERSON',
    ]);
    expect((await get(both, own.org)).json<Run>().actions['approve']).toBe(false);
    await expect(
      run(`update pay_run set status = 'approved', approved_by = $2 where owner_org_id = $1`, [
        own.org,
        both.person.userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'pay_run_second_person' });
  });

  it('gives each step to its own role only', async () => {
    const own = await company(['Amal']);
    const bank = await member(['wps_submitter'], own.hr);
    await calculated(own);

    expect((await step(own.finance, own.org, 'submit', 1)).statusCode).toBe(403);
    expect((await step(bank, own.org, 'submit', 1)).statusCode).toBe(403);
    expect((await get(bank, own.org)).statusCode).toBe(200);
    const submitted = (await step(own.hr, own.org, 'submit', 1)).json<Run>();
    expect((await step(own.hr, own.org, 'approve', submitted.rowVersion)).statusCode).toBe(403);
  });

  it('submits no run with a blocked line, and takes no step on an old version', async () => {
    const own = await company(['Amal']);
    await calculated(own, blockedLine);

    const blocked = await step(own.hr, own.org, 'submit', 1);
    const stale = await step(own.hr, own.org, 'submit', 7);
    const early = await step(own.finance, own.org, 'approve', 1);

    expect(blocked.json<{ code: string }>().code).toBe('PAY_RUN_HAS_BLOCKED_LINES');
    expect(stale.statusCode).toBe(409);
    expect(early.json<{ code: string }>().code).toBe('PAY_RUN_STEP_NOT_ALLOWED');
    const line = (await get(own.hr, own.org)).json<Run>().lines[0];
    expect(line?.figures?.blockers).toEqual(['day_missing']);
  });
});
