import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import {
  encodeRecordNumber,
  NUMBERING_ERROR_REASONS,
  NumberingError,
  NumberingService,
} from '../src/platform/numbering/index.js';
import { NumberingSchemeService } from '../src/platform/numbering/numbering-scheme.service.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// P-NUM (AC-45): versioned number patterns, the number register and scoped counters.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const CONTRACTOR = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
const CONSULTANT = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
// Spare projects, for tests that need a series with nothing stored or issued.
const SCOPED = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const LOCKS = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';
const REFERENCES = 'a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4';
const DRAWINGS = 'a5a5a5a5-a5a5-4a5a-8a5a-a5a5a5a5a5a5';
const SUBMITTALS = 'a6a6a6a6-a6a6-4a6a-8a6a-a6a6a6a6a6a6';
const TAKEN = 'a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7';

const caller = { tenantId: TENANT, userId: USER, orgId: CONTRACTOR };

let postgres: MigratedPostgres;
let database: Database;
let schemes: NumberingSchemeService;
const numbering = new NumberingService({ debug: () => undefined });

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [TENANT]);
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'AZR')`,
    [PROJECT, TENANT],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $4, 'Scoped', 'SCP'), ($2, $4, 'Locks', 'LCK'), ($3, $4, 'References', 'REF')`,
    [SCOPED, LOCKS, REFERENCES, TENANT],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $4, 'Drawings', 'DRW'), ($2, $4, 'Submittals', 'SBM'), ($3, $4, 'Taken', 'TKN')`,
    [DRAWINGS, SUBMITTALS, TAKEN, TENANT],
  );
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Main contractor', '{main_contractor}'), ($2, $3, 'Consultant', '{lead_consultant}')`,
    [CONTRACTOR, CONSULTANT, TENANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status) values
       ($1, $2, $3, 'main_contractor', 'user', 'active'), ($1, $2, $4, 'lead_consultant', 'user', 'active')`,
    [TENANT, PROJECT, CONTRACTOR, CONSULTANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     select $1, p, $2, 'main_contractor', 'user', 'active' from unnest($3::uuid[]) as p`,
    [TENANT, CONTRACTOR, [SCOPED, LOCKS, REFERENCES, DRAWINGS, SUBMITTALS, TAKEN]],
  );
  database = postgres.createAppDatabase(20);
  schemes = new NumberingSchemeService(database, new AuditWriter(), { info: () => undefined });
});

afterAll(async () => {
  await postgres.stop();
});

const set = (
  series: string,
  pattern: string,
  ifMatch = 0,
  sequenceScope: 'project_type' | 'originator_org' | 'project_type_discipline' = 'project_type',
  project = PROJECT,
) =>
  schemes.set(caller, project, series, ifMatch, {
    pattern,
    sequenceScope,
    reason: 'project numbering procedure',
  });

const allocate = (series: string, values?: Record<string, string>, project = PROJECT) =>
  database.withScope({ tenantId: TENANT, projectId: project }, (tx) =>
    numbering.allocateNumber(tx, {
      projectId: project,
      series,
      ...(values === undefined ? {} : { values }),
    }),
  );

const reason = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NumberingError) return error.reason;
    throw error;
  }
  return 'resolved';
};

const versionsOf = async (series: string) => {
  const { rows } = await postgres.adminPool.query<{ pattern: string; reason: string }>(
    `select pattern, reason from record_numbering_scheme where series = $1 order by version`,
    [series],
  );
  return rows;
};

const issuedOf = async (series: string) => {
  const { rows } = await postgres.adminPool.query<{ number: string; scheme_version: string }>(
    `select number, scheme_version from record_number_issue where series = $1 order by sequence_value`,
    [series],
  );
  return rows.map((row) => [row.number, Number(row.scheme_version)]);
};

const inProject = <T>(work: Parameters<Database['withScope']>[1], project = PROJECT) =>
  database.withScope({ tenantId: TENANT, projectId: project }, work) as Promise<T>;

describe('a stored pattern', () => {
  it('forms the numbers of its series and is audited', async () => {
    const stored = await set('RFI', '{PROJ}/RFI/{SEQ:3}');
    await set('RFI', 'Q-{PROJ}-{SEQ:5}', stored.rowVersion);

    expect((await allocate('RFI')).formatted).toBe('Q-AZR-00001');
    expect((await allocate('RFI')).formatted).toBe('Q-AZR-00002');
    const { rows } = await postgres.adminPool.query<{ action: string }>(
      `select action from audit_event where record_type = 'record_numbering_scheme' order by seq`,
    );
    expect(rows.map((row) => row.action)).toEqual([
      'numbering.scheme_set',
      'numbering.scheme_changed',
    ]);
  });

  it('keeps the default format for a series without one', async () => {
    expect((await allocate('MEMO')).formatted).toBe('MEMO-AZR-0001');
  });

  it('refuses a stale If-Match', async () => {
    await set('TMT', 'T-{SEQ:4}');
    expect(await reason(set('TMT', 'U-{SEQ:4}', 0))).toBe(NUMBERING_ERROR_REASONS.staleVersion);
    expect(await reason(set('TMT', 'U-{SEQ:4}', 7))).toBe(NUMBERING_ERROR_REASONS.staleVersion);
    expect(await versionsOf('TMT')).toHaveLength(1);
  });

  it('is changed by the main contractor only', async () => {
    const other = { ...caller, orgId: CONSULTANT };
    expect(
      await reason(
        schemes.set(other, PROJECT, 'LTR', 0, {
          pattern: 'L-{SEQ:4}',
          sequenceScope: 'project_type',
          reason: 'not theirs to set',
        }),
      ),
    ).toBe(NUMBERING_ERROR_REASONS.notMainContractor);
    expect(await reason(schemes.preview(other, PROJECT, 'LTR', {}))).toBe(
      NUMBERING_ERROR_REASONS.notMainContractor,
    );
  });

  it('is previewed without using a number up', async () => {
    expect(await schemes.preview(caller, PROJECT, 'PIN', {})).toBe('PIN-AZR-0001');
    expect(await schemes.preview(caller, PROJECT, 'PIN', { pattern: 'P{YY}-{SEQ:2}' })).toMatch(
      /^P\d{2}-01$/,
    );
    expect((await allocate('PIN')).value).toBe(1);
    expect(await schemes.preview(caller, PROJECT, 'PIN', {})).toBe('PIN-AZR-0002');
    expect((await allocate('PIN')).value).toBe(2);
  });
});

describe('a pattern changed after numbers were issued (AC-45)', () => {
  it('applies to new numbers only, goes on counting and records the version of each', async () => {
    await allocate('EI');
    const first = await set('EI', 'EI/{PROJ}/{SEQ:4}');
    await allocate('EI');
    await set('EI', 'SI-{SEQ:3}', first.rowVersion);
    await allocate('EI');

    expect(await issuedOf('EI')).toEqual([
      ['EI-AZR-0001', 0],
      ['EI/AZR/0002', 1],
      ['SI-003', 2],
    ]);
    expect(await versionsOf('EI')).toEqual([
      { pattern: 'EI/{PROJ}/{SEQ:4}', reason: 'project numbering procedure' },
      { pattern: 'SI-{SEQ:3}', reason: 'project numbering procedure' },
    ]);
    expect((await schemes.get(caller, PROJECT, 'EI')).isScopeFrozen).toBe(true);
  });

  it('keeps the sequence scope, in the service and in the database', async () => {
    await allocate('DWG');
    await expect(set('DWG', 'A-{ORG}-{SEQ:4}', 0, 'originator_org')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.schemeFrozen,
    });

    await expect(
      inProject((tx) =>
        tx.execute(
          `insert into record_numbering_scheme (tenant_id, project_id, series, pattern, sequence_scope, version, reason, created_by)
           values ('${TENANT}', '${PROJECT}', 'DWG', 'A-{ORG}-{SEQ:4}', 'originator_org', 1, 'x', '${USER}')`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'record_numbering_scheme_frozen' } });
  });

  it.each([
    [`update record_numbering_scheme set pattern = 'Z-{SEQ:4}'`, /permission denied/],
    [`delete from record_number_issue`, /permission denied/],
    [`update record_number_counter set next_value = 2`, /never goes back/],
  ])('cannot rewrite history: %s', async (statement, message) => {
    await set('PRM', 'PRM-{SEQ:4}', (await schemes.get(caller, PROJECT, 'PRM')).rowVersion);
    await allocate('PRM');
    await allocate('PRM');

    await expect(inProject((tx) => tx.execute(statement))).rejects.toMatchObject({
      cause: { message: expect.stringMatching(message) as string },
    });
  });

  it('refuses a number that already exists, clearly and without skipping it', async () => {
    // As an import would record a number that came from outside.
    await inProject((tx) =>
      tx.execute(
        `insert into record_number_issue (tenant_id, project_id, series, number)
         values ('${TENANT}', '${PROJECT}', 'LTR', 'OLD-002')`,
      ),
    );
    const stored = await set('LTR', 'OLD-{SEQ:3}');
    expect((await allocate('LTR')).formatted).toBe('OLD-001');

    await expect(schemes.preview(caller, PROJECT, 'LTR', {})).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.numberTaken,
    });
    await expect(allocate('LTR')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.numberTaken,
      message: expect.stringContaining('OLD-002') as string,
    });
    await set('LTR', 'NEW-{SEQ:3}', stored.rowVersion);

    expect((await allocate('LTR')).formatted).toBe('NEW-002');
  });

  it('gives a number with a slash that is safe in a path once encoded', async () => {
    await set('MOM', '{PROJ}/MOM/{SEQ:3}');
    const { formatted } = await allocate('MOM');

    expect(formatted).toBe('AZR/MOM/001');
    expect(encodeRecordNumber(formatted)).toBe('AZR%2FMOM%2F001');
  });

  it('leaves no trace when the only allocation rolls back', async () => {
    await expect(
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
        await numbering.allocateNumber(tx, { projectId: PROJECT, series: 'SUB' });
        throw new Error('the record insert failed');
      }),
    ).rejects.toThrow('the record insert failed');

    await set('SUB', 'W-{ORG}-{SEQ:4}', 0, 'originator_org');

    expect(await issuedOf('SUB')).toEqual([]);
    expect((await allocate('SUB', { originatorCode: 'MEC' })).formatted).toBe('W-MEC-0001');
  });
});

describe('a change and an issue at the same moment', () => {
  // Holds one side open until the other is queued behind it, in both orders.
  const held = () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  };
  const waiters = async (): Promise<number> => {
    const { rows } = await postgres.adminPool.query<{ n: number }>(
      `select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
    );
    return rows[0]?.n ?? 0;
  };
  const untilQueued = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if ((await waiters()) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('the second transaction never queued on the series lock');
  };

  // An allocation held open after its number is formed; the other side must queue behind it.
  const holdIssue = async (series: string, values?: Record<string, string>, project = PROJECT) => {
    const { gate, release } = held();
    let issued: () => void = () => undefined;
    const hasNumber = new Promise<void>((resolve) => {
      issued = resolve;
    });
    const issue = database.withScope({ tenantId: TENANT, projectId: project }, async (tx) => {
      const number = await numbering.allocateNumber(tx, {
        projectId: project,
        series,
        ...(values === undefined ? {} : { values }),
      });
      issued();
      await gate;
      return number;
    });
    await hasNumber;
    return { issue, release };
  };

  it('a change that arrives while a number is being issued applies from the next one', async () => {
    const { issue, release } = await holdIssue('NCR');
    const change = set('NCR', 'N-{SEQ:4}');
    await untilQueued();
    release();

    expect((await issue).formatted).toBe('NCR-AZR-0001');
    await change;
    await allocate('NCR');
    expect(await issuedOf('NCR')).toEqual([
      ['NCR-AZR-0001', 0],
      ['N-0002', 1],
    ]);
  });

  it('a change of scope that arrives while the first number is being issued is refused', async () => {
    const { issue, release } = await holdIssue('DWG', undefined, LOCKS);
    const change = reason(set('DWG', 'C-{ORG}-{SEQ:4}', 0, 'originator_org', LOCKS));
    await untilQueued();
    release();

    await issue;
    expect(await change).toBe(NUMBERING_ERROR_REASONS.schemeFrozen);
    const { rows } = await postgres.adminPool.query(
      `select 1 from record_numbering_scheme where project_id = $1`,
      [LOCKS],
    );
    expect(rows).toEqual([]);
  });

  const withinTwoSeconds = <T>(promise: Promise<T>): Promise<T | 'blocked'> =>
    Promise.race([
      promise,
      new Promise<'blocked'>((resolve) => {
        setTimeout(() => {
          resolve('blocked');
        }, 2000);
      }),
    ]);

  it('one originator never waits for another (design 02 section 2.2)', async () => {
    await set('SUB', 'K-{ORG}-{SEQ:3}', 0, 'originator_org', LOCKS);
    const { issue, release } = await holdIssue('SUB', { originatorCode: 'AAA' }, LOCKS);

    const other = allocate('SUB', { originatorCode: 'BBB' }, LOCKS).then((n) => n.formatted);
    const early = await withinTwoSeconds(other);
    release();
    await Promise.all([issue, other]);

    expect(early).toBe('K-BBB-001');
  });

  it('a waiting change is not starved: later numbers queue behind it', async () => {
    const { issue, release } = await holdIssue('EI', undefined, LOCKS);
    const change = set('EI', 'L-{SEQ:4}', 0, 'project_type', LOCKS);
    await untilQueued();
    const later = allocate('EI', undefined, LOCKS);
    for (let attempt = 0; attempt < 200 && (await waiters()) < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(await waiters()).toBe(2);
    release();

    await Promise.all([issue, change]);
    expect((await later).formatted).toBe('L-0002');
  });

  it('a transaction that holds a number can take the change lock while a change waits', async () => {
    const { gate, release } = held();
    let issued: () => void = () => undefined;
    const hasNumber = new Promise<void>((resolve) => {
      issued = resolve;
    });
    const both = inProject(async (tx) => {
      await numbering.allocateNumber(tx, { projectId: LOCKS, series: 'AI' });
      issued();
      await gate;
      await tx.execute(`select pm_numbering_lock('${LOCKS}', 'AI')`);
    }, LOCKS);
    await hasNumber;
    const change = set('AI', 'G-{SEQ:4}', 0, 'project_type', LOCKS);
    await untilQueued();
    release();

    await expect(Promise.all([both, change])).resolves.toBeDefined();
  });

  it('a counter written past the service still queues on a change (database guard)', async () => {
    const { gate, release } = held();
    let written: () => void = () => undefined;
    const hasWritten = new Promise<void>((resolve) => {
      written = resolve;
    });
    const change = inProject(async (tx) => {
      await tx.execute(`select pm_numbering_lock('${LOCKS}', 'PRM')`);
      written();
      await gate;
    }, LOCKS);
    await hasWritten;
    const insert = inProject(
      (tx) =>
        tx.execute(
          `insert into record_number_counter (tenant_id, project_id, series, next_value)
           values ('${TENANT}', '${LOCKS}', 'PRM', 2)`,
        ),
      LOCKS,
    );
    await untilQueued();
    release();

    await Promise.all([change, insert]);
  });

  it('two editors with the same If-Match: one wins, the other is told it is stale', async () => {
    const outcomes = await Promise.all(
      ['E1-{SEQ:4}', 'E2-{SEQ:4}'].map((pattern) =>
        reason(set('MEMO', pattern, 0, 'project_type', LOCKS)),
      ),
    );

    expect([...outcomes].sort()).toEqual([NUMBERING_ERROR_REASONS.staleVersion, 'resolved']);
  });

  it('a number that arrives while the pattern is being changed uses the new pattern', async () => {
    const { gate, release } = held();
    let written: () => void = () => undefined;
    const hasWritten = new Promise<void>((resolve) => {
      written = resolve;
    });
    const change = inProject(async (tx) => {
      await tx.execute(
        `insert into record_numbering_scheme (tenant_id, project_id, series, pattern, sequence_scope, version, reason, created_by)
         values ('${TENANT}', '${PROJECT}', 'MIR', 'M-{SEQ:4}', 'project_type', 1, 'x', '${USER}')`,
      );
      written();
      await gate;
    });
    await hasWritten;
    const issue = allocate('MIR');
    await untilQueued();
    release();
    await change;

    expect((await issue).formatted).toBe('M-0001');
    expect(await issuedOf('MIR')).toEqual([['M-0001', 1]]);
  });
});

describe('scoped sequences', () => {
  it('counts per originating organisation and consumes nothing when a code is missing', async () => {
    await set('SUB', 'C-{ORG}-{SEQ:3}', 0, 'originator_org', SCOPED);

    expect(await reason(allocate('SUB', undefined, SCOPED))).toBe(
      NUMBERING_ERROR_REASONS.valueMissing,
    );
    expect((await allocate('SUB', { originatorCode: 'MEC' }, SCOPED)).formatted).toBe('C-MEC-001');
    expect((await allocate('SUB', { originatorCode: 'ARC' }, SCOPED)).formatted).toBe('C-ARC-001');
    expect((await allocate('SUB', { originatorCode: 'MEC' }, SCOPED)).formatted).toBe('C-MEC-002');
  });

  it('counts per type and discipline, gap-free under concurrency', async () => {
    await set('DWG', '{TYPE}-{DISC}-{SEQ:4}', 0, 'project_type_discipline', SCOPED);
    const issue = (disciplineCode: string) =>
      allocate('DWG', { typeCode: 'SD', disciplineCode }, SCOPED).then(
        (number) => number.formatted,
      );

    const numbers = await Promise.all(
      Array.from({ length: 20 }, (_unused, i) => issue(i % 2 === 0 ? 'ARC' : 'STR')),
    );

    const expected = ['ARC', 'STR'].flatMap((discipline) =>
      Array.from(
        { length: 10 },
        (_unused, i) => `SD-${discipline}-${String(i + 1).padStart(4, '0')}`,
      ),
    );
    expect([...numbers].sort()).toEqual(expected);
  });
});

describe('a reference is unique in a project across all series', () => {
  const inReferences = (series: string, pattern: string) =>
    set(series, pattern, 0, 'project_type', REFERENCES);

  it('refuses a pattern that could print what another series prints, naming it', async () => {
    await inReferences('RFI', 'X-{SEQ:4}');

    await expect(inReferences('EI', 'X-{SEQ:2}')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.patternCollision,
      message: expect.stringContaining('RFI') as string,
    });
    // The default of a series that has stored nothing counts too.
    await expect(inReferences('AI', 'TMT-{PROJ}-{SEQ:4}')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.patternCollision,
      message: expect.stringContaining('TMT') as string,
    });
  });

  it('refuses one of two colliding changes made at the same moment', async () => {
    const outcomes = await Promise.all(
      ['LTR', 'PRM'].map((series) => reason(inReferences(series, 'Y-{SEQ:4}'))),
    );

    expect([...outcomes].sort()).toEqual([NUMBERING_ERROR_REASONS.patternCollision, 'resolved']);
  });

  it('is backed by the register, whatever the series and the case', async () => {
    const insert = (series: string, number: string) =>
      inProject(
        (tx) =>
          tx.execute(
            `insert into record_number_issue (tenant_id, project_id, series, number)
             values ('${TENANT}', '${REFERENCES}', '${series}', '${number}')`,
          ),
        REFERENCES,
      );
    await insert('WIR', 'imp-9');

    await expect(insert('MIR', 'IMP-9')).rejects.toMatchObject({
      cause: { constraint: 'record_number_issue_number_uq' },
    });
  });

  it.each([
    ['WIR', 'W-{ORG}-{SEQ:4}'],
    ['ARQ', 'A-{DISC}-{SEQ:4}'],
    ['ZZZ', 'Z-{ZONE}-{SEQ:4}'],
    ['DWG', 'D-{ZONE}-{SEQ:4}'],
    ['LTR', 'L-{ORG}-{SEQ:4}'],
  ])('refuses a code the records of %s cannot supply', async (series, pattern) => {
    await expect(inReferences(series, pattern)).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.patternInvalid,
    });
  });
});

describe('the main contractor check', () => {
  it.each([
    ['removed', `status = 'removed'`],
    ['soft-deleted', `deleted_at = now()`],
  ])('refuses a participant that is %s', async (_name, change) => {
    const where = `where project_id = '${REFERENCES}' and organisation_id = '${CONTRACTOR}'`;
    await postgres.adminPool.query(`update participants set ${change} ${where}`);
    try {
      expect(await reason(schemes.preview(caller, REFERENCES, 'PIN', {}))).toBe(
        NUMBERING_ERROR_REASONS.notMainContractor,
      );
    } finally {
      await postgres.adminPool.query(
        `update participants set status = 'active', deleted_at = null ${where}`,
      );
    }
  });
});

describe('{YY} and {YYYY} are the year in the project time zone (Asia/Dubai)', () => {
  it.each([
    ['2026-12-31T19:59:00Z', '26'],
    ['2026-12-31T22:00:00Z', '27'],
  ])('at %s it prints %s and the full year', async (instant, year) => {
    const clocked = new NumberingService({ debug: () => undefined }, () => new Date(instant));
    const series = `Y${year}`;
    await set(series, `${series}-{YY}-{YYYY}-{SEQ:2}`, 0, 'project_type', REFERENCES);

    const { formatted } = await inProject<{ formatted: string }>(
      (tx) => clocked.allocateNumber(tx, { projectId: REFERENCES, series }),
      REFERENCES,
    );

    expect(formatted).toBe(`${series}-${year}-20${year}-01`);
  });
});

describe('patterns that projects bring', () => {
  const COMMON = [
    '{DISC}-{TYPE}-{SEQ:4}',
    '{TYPE}-{DISC}-{SEQ:4}',
    '{ORG}-{TYPE}-{SEQ:4}',
    '{TYPE}-{PROJ}-{SEQ:4}',
    '{ORG}-{PROJ}-{SEQ:4}',
    '{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}',
    '{PROJ}-{DISC}-{SEQ:4}',
    '{PROJ}-{TYPE}-{SEQ:4}',
    '{PROJ}-{ORG}-{SEQ:4}',
    '{ORG}-{SEQ:4}',
  ];

  describe.each([
    ['DWG', DRAWINGS],
    ['SUB', SUBMITTALS],
  ])('for %s', (series, project) => {
    it.each(COMMON.map((pattern, version) => [pattern, version] as const))(
      'accepts %s',
      async (pattern, version) => {
        await expect(set(series, pattern, version, 'project_type', project)).resolves.toMatchObject(
          { rowVersion: version + 1 },
        );
      },
    );
  });
});

describe('a number another series already holds', () => {
  it('names that series, consumes nothing, and a new pattern lets the next number issue', async () => {
    const values = { typeCode: 'RFI' };
    await allocate('RFI', undefined, TAKEN);
    await set('SUB', '{TYPE}-{PROJ}-{SEQ:4}', 0, 'project_type', TAKEN);

    await expect(allocate('SUB', values, TAKEN)).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.numberTaken,
      message: expect.stringContaining('series RFI') as string,
      clientParams: { series: 'RFI' },
    });
    const { rows } = await postgres.adminPool.query(
      `select 1 from record_number_counter where project_id = $1 and series = 'SUB'`,
      [TAKEN],
    );
    expect(rows).toEqual([]);
    await expect(schemes.preview(caller, TAKEN, 'SUB', values)).rejects.toMatchObject({
      clientParams: { series: 'RFI' },
    });

    await set('SUB', 'S-{TYPE}-{PROJ}-{SEQ:4}', 1, 'project_type', TAKEN);

    expect((await allocate('SUB', values, TAKEN)).formatted).toBe('S-RFI-TKN-0001');
  });
});
