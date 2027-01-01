import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAttendedHeadcount } from '../src/modules/roster/index.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';
import { PROJECT_A1, PROJECT_A2, TENANT_A } from './support/project-structure-fixture.js';

// Which attendance events put a person on site on a report's day (design 06 AD-10: an unverified
// event never counts until a reviewer confirms it). The function behind the count is asked itself.

let w: ReportWorld;
const workers: string[] = [];

const DAY = 86_400_000;
const siteDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(Date.now() + offset * DAY);

/** How one day's events arrived. */
interface Events {
  readonly via: 'device' | 'typed';
  readonly unverified?: string;
  readonly decision?: 'confirmed' | 'rejected';
  /** Each event is replaced by a confirmed correction that names nobody on this day. */
  readonly corrected?: 'confirmed' | 'rejected' | 'waiting';
  /** The moment in UTC; the default is 08:00 on site. */
  readonly time?: string;
  readonly projectId?: string;
}

let seq = 0;
const eventId = (time: number) => {
  const hex = time.toString(16).padStart(12, '0');
  seq += 1;
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${String(seq).padStart(12, '0')}`;
};

/** The rows as ingest and hand entry leave them; their own rules are tested where they live. */
async function record(day: string, events: Events, who = workers): Promise<void> {
  const client = await w.f.db.postgres.adminPool.connect();
  const projectId = events.projectId ?? PROJECT_A1;
  const deviceId = randomUUID();
  const insert = async (id: string, workerId: string, at: Date, corrects: string | null) => {
    const typed = events.via === 'typed' || corrects !== null;
    const reason = typed ? 'MANUAL_PENDING_COSIGN' : (events.unverified ?? null);
    seq += 1;
    await client.query(
      `insert into attendance_event (id, tenant_id, project_id, device_id, device_seq,
         device_owner_org_id, no_stand_in_reason, worker_ref, worker_id, holder_org_id,
         employer_org_id, direction, verification_method, device_time, received_at, skew_seconds,
         verification, unverified_reason, entry_reason, entered_by, corrects_event_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8::uuid::text, $8::uuid, $9::uuid, $9::uuid, 'in', $10,
         $11, $11, 0, $12, $13, $14, $15, $16)`,
      [
        id,
        TENANT_A,
        projectId,
        typed ? null : deviceId,
        typed ? null : seq,
        typed ? null : w.engineer.orgId,
        typed ? null : 'NO_MAIN_CONTRACTOR',
        workerId,
        w.engineer.orgId,
        typed ? 'manual' : 'card',
        at,
        reason === null ? 'verified' : 'unverified',
        reason,
        typed ? (corrects === null ? 'DEVICE_UNAVAILABLE' : 'WRONG_RECORD') : null,
        typed ? w.manager.userId : null,
        corrects,
      ],
    );
  };
  const decide = (id: string, decision: 'confirmed' | 'rejected') =>
    client.query(
      `insert into attendance_event_decision (id, tenant_id, project_id, event_id, decision,
         refusal_reason, decided_by)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
      [
        TENANT_A,
        projectId,
        id,
        decision,
        decision === 'rejected' ? 'NOT_ON_SITE' : null,
        w.engineer.userId,
      ],
    );
  try {
    await client.query('set session_replication_role = replica');
    const start = new Date(events.time ?? `${day}T04:00:00Z`).getTime();
    for (const [n, workerId] of who.entries()) {
      const id = eventId(start + n);
      await insert(id, workerId, new Date(start + n), null);
      if (events.decision !== undefined) await decide(id, events.decision);
      if (events.corrected) {
        // The correction moves the event to another day.
        const moved = start - 30 * DAY + n;
        const correction = eventId(moved);
        await insert(correction, workerId, new Date(moved), id);
        if (events.corrected !== 'waiting') await decide(correction, events.corrected);
      }
    }
    await client.query('set session_replication_role = origin');
  } finally {
    client.release();
  }
}

const attendedOn = async (day: string) => {
  const scope = { tenantId: TENANT_A, projectId: PROJECT_A1 };
  const counted = await w.f.db.database.withScope(scope, (tx) => readAttendedHeadcount(tx, day));
  return { attended: counted.attended, total: counted.total.deployed };
};

beforeAll(async () => {
  w = await startReportWorld();
  const { adminPool } = w.f.db.postgres;
  const { rows } = await adminPool.query<{ id: string }>(
    `select id from trade where code = 'mason'`,
  );
  for (let n = 0; n < 6; n += 1) {
    const workerId = randomUUID();
    workers.push(workerId);
    await adminPool.query(
      `insert into worker (tenant_id, id, owner_org_id, employer_org_id, full_name, status)
       values ($1, $2, $3, $3, 'Worker', 'active')`,
      [TENANT_A, workerId, w.engineer.orgId],
    );
    await adminPool.query(
      `insert into project_person (tenant_id, project_id, id, owner_org_id, employer_org_id,
         worker_id, trade_id, from_date, status)
       values ($1, $2, gen_random_uuid(), $3, $3, $4, $5, $6, 'active')`,
      [TENANT_A, PROJECT_A1, w.engineer.orgId, workerId, rows[0]?.id, siteDay(-90)],
    );
  }
});

afterAll(async () => {
  await w.stop();
});

const ON_SITE = { attended: true, total: 6 };
const NOBODY = { attended: false, total: 0 };

const CASES: readonly (readonly [string, Events, typeof ON_SITE])[] = [
  ['a verified gate event', { via: 'device' }, ON_SITE],
  [
    'a gate event of a revoked device',
    { via: 'device', unverified: 'LATE_FROM_REVOKED_DEVICE' },
    NOBODY,
  ],
  ['a gate event from a stale list', { via: 'device', unverified: 'LIST_STALE' }, NOBODY],
  ['a gate event with a skewed clock', { via: 'device', unverified: 'CLOCK_SKEW' }, NOBODY],
  ['a typed entry that waits', { via: 'typed' }, NOBODY],
  ['a typed entry that was refused', { via: 'typed', decision: 'rejected' }, NOBODY],
  ['a typed entry that was confirmed', { via: 'typed', decision: 'confirmed' }, ON_SITE],
  [
    'a gate event that a confirmed entry corrects',
    { via: 'device', corrected: 'confirmed' },
    NOBODY,
  ],
  ['a gate event whose correction still waits', { via: 'device', corrected: 'waiting' }, ON_SITE],
  ['a gate event whose correction was refused', { via: 'device', corrected: 'rejected' }, ON_SITE],
];

describe('who counts as on site', () => {
  it.each(CASES.map(([name, events, expected], index) => ({ name, events, expected, index })))(
    '$name',
    async ({ events, expected, index }) => {
      const day = siteDay(-2 - index);
      await record(day, events);

      expect(await attendedOn(day)).toEqual(expected);
    },
  );

  it('takes the day as the site tells it, from midnight to midnight', async () => {
    const day = siteDay(-20);
    // 00:00:00 in Dubai is 20:00:00 UTC the evening before.
    await record(day, { via: 'device', time: `${siteDay(-21)}T20:00:00Z` });

    expect([await attendedOn(siteDay(-21)), await attendedOn(day)]).toEqual([NOBODY, ON_SITE]);
  });

  it('counts no event of another project', async () => {
    const day = siteDay(-40);
    await record(day, { via: 'device', projectId: PROJECT_A2 });

    expect(await attendedOn(day)).toEqual(NOBODY);
  });
});

describe('who of the roster counts', () => {
  const pool = () => w.f.db.postgres.adminPool;

  it.each([
    ['one who had left before that day', `to_date = $1::date - 1`, `to_date = null`, -50],
    ['one who had not yet joined', `from_date = $1::date + 1`, `from_date = $1::date - 90`, -55],
    [
      'one who is only planned',
      `status = 'planned', from_date = $1::date - 90`,
      `status = 'active', from_date = $1::date - 90`,
      -60,
    ],
  ] as const)('not %s', async (_name, change, restore, offset) => {
    const day = siteDay(offset);
    await record(day, { via: 'device' });
    await pool().query(`update project_person set ${change}`, [day]);
    try {
      expect(await attendedOn(day)).toEqual(NOBODY);
    } finally {
      await pool().query(
        `update project_person set ${restore}`,
        restore.includes('$1') ? [day] : [],
      );
    }
  });

  it('not one whose employer was removed from the project', async () => {
    const day = siteDay(-45);
    await record(day, { via: 'device' });
    const setStatus = async (status: string) => {
      const client = await pool().connect();
      try {
        await client.query('set session_replication_role = replica');
        await client.query(`update participants set status = $2 where organisation_id = $1`, [
          w.engineer.orgId,
          status,
        ]);
        await client.query('set session_replication_role = origin');
      } finally {
        client.release();
      }
    };
    await setStatus('removed');
    try {
      expect(await attendedOn(day)).toEqual(NOBODY);
    } finally {
      await setStatus('active');
    }
  });
});

/** So many people of one employer and trade, on the roster of one company for one day. */
interface Crew {
  readonly employer: 'x' | 'y';
  readonly people: number;
  readonly trade?: 'mason' | 'electrician';
  /** Who holds their roster entry; the employer itself unless the main contractor does. */
  readonly heldByMain?: boolean;
}

describe('the counts of a day are pooled as those of today are (RULINGS section 22)', () => {
  const orgs = { x: randomUUID(), y: randomUUID() };

  beforeAll(async () => {
    const { adminPool } = w.f.db.postgres;
    for (const [name, id] of Object.entries(orgs)) {
      await adminPool.query(
        `insert into organisations (id, tenant_id, legal_name_en, party_types)
         values ($1, $2, $3, array['enabling_contractor'])`,
        [id, TENANT_A, `Crew ${name}`],
      );
      await adminPool.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         values ($1, $2, $3, 'enabling_contractor', 'active')`,
        [TENANT_A, PROJECT_A1, id],
      );
    }
    await adminPool.query(
      `insert into trade (tenant_id, id, code, name_en, name_ar)
       values ($1, gen_random_uuid(), 'electrician', 'Electrician', 'كهربائي')`,
      [TENANT_A],
    );
  });

  async function onSite(day: string, crews: readonly Crew[]) {
    const ids: string[] = [];
    // Who may hold whose roster entry is the roster's rule, tested there: the rows go in as they
    // would stand, with two holders for one employer.
    const client = await w.f.db.postgres.adminPool.connect();
    await client.query('set session_replication_role = replica');
    for (const { employer, people, trade = 'mason', heldByMain = false } of crews) {
      for (let n = 0; n < people; n += 1) {
        const workerId = randomUUID();
        const holder = heldByMain ? w.engineer.orgId : orgs[employer];
        await client.query(
          `insert into worker (tenant_id, id, owner_org_id, employer_org_id, full_name, status)
           values ($1, $2, $3, $4, 'Worker', 'active')`,
          [TENANT_A, workerId, holder, orgs[employer]],
        );
        await client.query(
          `insert into project_person (tenant_id, project_id, id, owner_org_id, employer_org_id,
             worker_id, trade_id, from_date, to_date, status)
           select $1, $2, gen_random_uuid(), $3, $4, $5, id, $6, $6, 'ended'
             from trade where code = $7`,
          [TENANT_A, PROJECT_A1, holder, orgs[employer], workerId, day, trade],
        );
        ids.push(workerId);
      }
    }
    await client.query('set session_replication_role = origin');
    client.release();
    await record(day, { via: 'device' }, ids);
    const scope = { tenantId: TENANT_A, projectId: PROJECT_A1 };
    const counted = await w.f.db.database.withScope(scope, (tx) => readAttendedHeadcount(tx, day));
    const named = (id: string) => (id === orgs.x ? 'x' : 'y');
    return {
      companies: Object.fromEntries(
        counted.companies.map((company) => [
          named(company.organisationId),
          Object.fromEntries(
            company.trades.map((line) => [line.tradeCode ?? 'other', line.deployed]),
          ),
        ]),
      ),
      others: counted.others?.deployed ?? null,
      incomplete: counted.incomplete,
    };
  }

  it.each([
    {
      name: 'a company of five or more has its line, trade by trade',
      crews: [
        { employer: 'x', people: 6 },
        { employer: 'x', people: 5, trade: 'electrician' },
      ],
      expected: { companies: { x: { mason: 6, electrician: 5 } }, others: null },
    },
    {
      name: 'a trade of fewer than five takes the next into "other trades"',
      crews: [
        { employer: 'x', people: 6 },
        { employer: 'x', people: 3, trade: 'electrician' },
      ],
      expected: { companies: { x: { other: 9 } }, others: null },
    },
    {
      name: 'small companies of one holder appear together',
      crews: [
        { employer: 'x', people: 3, heldByMain: true },
        { employer: 'y', people: 3, heldByMain: true },
      ],
      expected: { companies: {}, others: 6 },
    },
    {
      name: 'small companies stay out when each holder could work out the other',
      crews: [
        { employer: 'x', people: 3 },
        { employer: 'y', people: 3 },
      ],
      expected: { companies: {}, others: null, incomplete: true },
    },
    {
      name: 'a small company alone is left out, and the answer says it is short',
      crews: [{ employer: 'x', people: 4 }],
      expected: { companies: {}, others: null, incomplete: true },
    },
    {
      name: 'a holder who could work out the rest sees no line',
      crews: [
        { employer: 'x', people: 5 },
        { employer: 'x', people: 2, heldByMain: true },
      ],
      expected: { companies: {}, others: null, incomplete: true },
    },
  ] as const)('$name', async ({ crews, expected }) => {
    pooled += 1;

    expect(await onSite(siteDay(-100 - pooled), crews)).toEqual({ incomplete: false, ...expected });
  });
});

let pooled = 0;
