import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Company, type Member, type PayWorld, startPayWorld } from './support/pay-company.js';
import { MONTH } from './support/pay-run-fixture.js';
import { insertVerifiedSwipe } from './support/verified-swipe.js';

/**
 * Pay terms and the calculation through real sign-ins (design payroll.md sections 1, 3 and 9): a
 * company's payroll person enters terms, the month is worked out from its gate records, and no
 * other company, the client side included, or a suspended company, gets anything.
 */
let world: PayWorld;

/** The dates of the test month that are not its weekly rest day, Sunday. */
const WORKING_DATES = Array.from(
  { length: 31 },
  (_, day) => `${MONTH}-${String(day + 1).padStart(2, '0')}`,
).filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0);

const terms = (over: object = {}) => ({
  effectiveMonth: MONTH,
  startDate: '2026-01-01',
  endDate: null,
  dailyMinutes: 480,
  restDay: 7,
  shiftWorker: false,
  unpaidBreakMinutes: 60,
  wage: { basicFils: 300_000, allowancesFils: { housing: 100_000 } },
  expectedRevision: null,
  ...over,
});

const profiles = (org: string) => `/api/v1/organisations/${org}/pay-profiles`;
const runUrl = (org: string, rest = '') => `/api/v1/organisations/${org}/pay-runs/${MONTH}${rest}`;

const list = (who: Member, org: string) => who.browser.request('GET', profiles(org));

const save = (who: Member, org: string, workerId: string, body: object) =>
  world.send(who, 'PUT', `${profiles(org)}/${workerId}`, body);

const calculate = (who: Member, org: string, expectedRowVersion: number | null = null) =>
  world.send(who, 'POST', runUrl(org, '/calculate'), { ramadan: [], expectedRowVersion });

const step = (who: Member, org: string, verb: string, version: number) =>
  world.send(who, 'POST', runUrl(org, `/${verb}`), undefined, {
    'if-match': `"${String(version)}"`,
  });

/** One eight-hour day with an unclocked hour of break, on every working date of the month. */
async function attendWholeMonth(company: Company, workerId: string): Promise<void> {
  for (const date of WORKING_DATES) {
    for (const [direction, time] of [
      ['in', '07:00'],
      ['out', '16:00'],
    ] as const) {
      await insertVerifiedSwipe(world.fixture.adminPool, {
        tenantId: world.tenantId,
        projectId: world.projectId,
        holderOrgId: company.org,
        workerId,
        direction,
        at: `${date}T${time}:00+04:00`,
      });
    }
  }
}

interface Saved {
  workerId: string;
  profile: { revision: number; wage: { basicFils: number } | null } | null;
}

interface Run {
  status: string;
  rowVersion: number;
  blockedCount: number;
  actions: Record<string, boolean>;
  lines: { fullName: string; figures: { netFils: number | null; blockers: string[] } | null }[];
}

const codeOf = (response: Awaited<ReturnType<typeof list>>) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

beforeAll(async () => {
  world = await startPayWorld();
});

afterAll(() => world.stop());

describe('pay terms', () => {
  it('keeps each change as a revision that only the next one may follow', async () => {
    const own = await world.company(['Amal']);
    const [worker] = own.workers;
    const id = worker?.workerId ?? '';

    const first = await save(own.hr, own.org, id, terms());
    const raised = terms({ wage: { basicFils: 350_000, allowancesFils: {} }, expectedRevision: 1 });
    const second = await save(own.hr, own.org, id, raised);
    const stale = await save(own.hr, own.org, id, raised);
    const seen = (await list(own.finance, own.org)).json<{ items: Saved[]; mayEdit: boolean }>();

    expect([first.statusCode, second.json<Saved>().profile?.revision]).toEqual([200, 2]);
    expect(codeOf(stale)).toEqual([409, 'STALE_VERSION']);
    expect(seen.items[0]?.profile?.wage?.basicFils).toBe(350_000);
    expect(seen.mayEdit).toBe(false);
  });

  it('records who changed and who read them, without a wage', async () => {
    const own = await world.company(['Amal']);
    await save(own.hr, own.org, own.workers[0]?.workerId ?? '', terms());
    await list(own.hr, own.org);

    const { rows } = await world.run<{ action: string; whole: string }>(
      `select action, row_to_json(audit_event)::text as whole from audit_event
       where actor_id::text = $1 and action like 'pay_profile.%' order by seq`,
      [own.hr.person.userId],
    );

    expect(rows.map((row) => row.action)).toEqual(['pay_profile.saved', 'pay_profile.list_read']);
    expect(rows.map((row) => row.whole).join()).not.toContain('300000');
  });

  it('may not be written by finance, and are kept for own workers only', async () => {
    const own = await world.company(['Amal']);
    const other = await world.company(['Zed']);

    const byFinance = await save(own.finance, own.org, own.workers[0]?.workerId ?? '', terms());
    const ofAnother = await save(own.hr, own.org, other.workers[0]?.workerId ?? '', terms());

    expect(byFinance.statusCode).toBe(403);
    expect(codeOf(ofAnother)).toEqual([422, 'PAY_PROFILE_NOT_OWN_WORKER']);
  });
});

describe('working out a month', () => {
  it('pays a worker with a full month at the gate, and blocks one with no record', async () => {
    const own = await world.company(['Amal', 'Bilal']);
    const [present, absent] = own.workers;
    await attendWholeMonth(own, present?.workerId ?? '');
    await save(own.hr, own.org, present?.workerId ?? '', terms());
    await save(own.hr, own.org, absent?.workerId ?? '', terms());

    const response = await calculate(own.hr, own.org);
    const page = (await own.hr.browser.request('GET', runUrl(own.org))).json<Run>();
    const byName = new Map(page.lines.map((line) => [line.fullName, line.figures]));

    expect([response.statusCode, page.blockedCount]).toEqual([200, 1]);
    expect([byName.get('Amal')?.netFils, byName.get('Amal')?.blockers]).toEqual([400_000, []]);
    expect(byName.get('Bilal')?.blockers).toContain('day_unaccounted');
  });

  it('goes to approval by a second person, and is then frozen', async () => {
    const own = await world.company(['Amal']);
    const id = own.workers[0]?.workerId ?? '';
    await attendWholeMonth(own, id);
    await save(own.hr, own.org, id, terms());

    const worked = (await calculate(own.hr, own.org)).json<Run>();
    const again = await calculate(own.hr, own.org);
    const submitted = (await step(own.hr, own.org, 'submit', worked.rowVersion)).json<Run>();
    const approved = (
      await step(own.finance, own.org, 'approve', submitted.rowVersion)
    ).json<Run>();
    const late = await calculate(own.hr, own.org, approved.rowVersion);

    expect([worked.status, worked.actions['submit']]).toEqual(['calculated', true]);
    expect(codeOf(again)).toEqual([409, 'STALE_VERSION']);
    expect(approved.status).toBe('approved');
    expect(codeOf(late)).toEqual([422, 'PAY_RUN_STEP_NOT_ALLOWED']);
  });

  it('is not approved by whoever changed the pay terms of somebody on it', async () => {
    const own = await world.company(['Amal']);
    const id = own.workers[0]?.workerId ?? '';
    await attendWholeMonth(own, id);
    const both = await world.member(['contractor_hr', 'finance_manager'], own.hr);
    await save(both, own.org, id, terms());

    const worked = (await calculate(own.hr, own.org)).json<Run>();
    const submitted = (await step(own.hr, own.org, 'submit', worked.rowVersion)).json<Run>();
    const refused = await step(both, own.org, 'approve', submitted.rowVersion);

    expect(codeOf(refused)).toEqual([422, 'PAY_RUN_SECOND_PERSON']);
  });

  it('is not approved by whoever entered the terms, however long before the month', async () => {
    const own = await world.company(['Amal']);
    const id = own.workers[0]?.workerId ?? '';
    await attendWholeMonth(own, id);
    const both = await world.member(['contractor_hr', 'finance_manager'], own.hr);
    await save(both, own.org, id, terms());
    await world.run(
      `update pay_profile set created_at = '2025-06-01T00:00:00Z' where worker_id = $1`,
      [id],
    );

    const worked = (await calculate(own.hr, own.org)).json<Run>();
    const submitted = (await step(own.hr, own.org, 'submit', worked.rowVersion)).json<Run>();
    const refused = await step(both, own.org, 'approve', submitted.rowVersion);

    expect(codeOf(refused)).toEqual([422, 'PAY_RUN_SECOND_PERSON']);
  });

  it('has nobody to pay where no terms were entered', async () => {
    const own = await world.company(['Amal']);

    expect(codeOf(await calculate(own.hr, own.org))).toEqual([422, 'PAY_RUN_NOBODY_TO_PAY']);
  });
});

describe('who gets nothing', () => {
  /** A company whose terms exist, so that a refusal hides something. */
  async function paid(): Promise<Company> {
    const own = await world.company(['Amal']);
    await save(own.hr, own.org, own.workers[0]?.workerId ?? '', terms());
    return own;
  }

  const tries = (who: Member, own: Company) =>
    Promise.all([
      list(who, own.org),
      save(who, own.org, own.workers[0]?.workerId ?? '', terms({ expectedRevision: 1 })),
      calculate(who, own.org),
    ]).then((responses) => responses.map((response) => response.statusCode));

  it.each([
    ['another contractor', 'main_contractor'],
    ['the client side', 'developer'],
  ])('%s, with payroll roles of its own', async (_, partyType) => {
    const own = await paid();
    const stranger = await world.member(['contractor_hr', 'finance_manager'], undefined, partyType);

    expect(await tries(stranger, own)).toEqual([404, 404, 404]);
  });

  it('a suspended company, its own payroll people included', async () => {
    const own = await paid();
    await world.run(`update participants set status = 'suspended' where id = $1`, [
      own.hr.person.participantId,
    ]);

    expect(await tries(own.hr, own)).toEqual([403, 403, 403]);
  });
});
