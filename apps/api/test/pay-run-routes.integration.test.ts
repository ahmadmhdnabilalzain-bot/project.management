import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayRunStore } from '../src/modules/payroll/index.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { type Member, type Company, type PayWorld, startPayWorld } from './support/pay-company.js';
import { blockedLine, calculation, linesFor, MONTH, payLine } from './support/pay-run-fixture.js';

/**
 * A company's pay run through real sign-ins (design payroll.md sections 1 and 9): the company's own
 * payroll people read it and take its steps, a second person approves, and no other company, the
 * host included, learns that it exists.
 */
let world: PayWorld;

const run: PayWorld['run'] = (text, values) => world.run(text, values);
const member: PayWorld['member'] = (...args) => world.member(...args);
const company: PayWorld['company'] = (names) => world.company(names);

/** The month's figures as given, kept for the company without the gate records behind them. */
async function calculated(of: Company, line = payLine(), actor = of.hr): Promise<void> {
  const store = new PayRunStore(world.app.app.get(ColumnEncryption), new AuditWriter());
  await world.database.withScope({ tenantId: world.tenantId, partyOrgId: of.org }, (tx) =>
    store.save(
      tx,
      { tenantId: world.tenantId, ownerOrgId: of.org, actorUserId: actor.person.userId },
      calculation(linesFor(of.workers, line)),
    ),
  );
}

const url = (org: string, rest = '') => `/api/v1/organisations/${org}/pay-runs/${MONTH}${rest}`;

const get = (who: Member, org: string, query = '') => who.browser.request('GET', url(org, query));

const step = (who: Member, org: string, verb: string, version: number, body?: object) =>
  world.send(who, 'POST', url(org, `/${verb}`), body, { 'if-match': `"${String(version)}"` });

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
  world = await startPayWorld();
});

afterAll(() => world.stop());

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
    expect(waiting.actions).toEqual({
      calculate: false,
      submit: false,
      approve: true,
      return: true,
    });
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
