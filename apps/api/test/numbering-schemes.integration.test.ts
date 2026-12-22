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
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Main contractor', '{contractor}'), ($2, $3, 'Consultant', '{consultant}')`,
    [CONTRACTOR, CONSULTANT, TENANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status) values
       ($1, $2, $3, 'contractor', 'active'), ($1, $2, $4, 'consultant', 'active')`,
    [TENANT, PROJECT, CONTRACTOR, CONSULTANT],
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
) =>
  schemes.set(caller, PROJECT, series, ifMatch, {
    pattern,
    sequenceScope,
    reason: 'project numbering procedure',
  });

const allocate = (series: string, values?: Record<string, string>) =>
  database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
    numbering.allocateNumber(tx, {
      projectId: PROJECT,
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

const inProject = <T>(work: Parameters<Database['withScope']>[1]) =>
  database.withScope({ tenantId: TENANT, projectId: PROJECT }, work) as Promise<T>;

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
    await allocate('AI');
    await expect(set('AI', 'A-{ORG}-{SEQ:4}', 0, 'originator_org')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.schemeFrozen,
    });

    await expect(
      inProject((tx) =>
        tx.execute(
          `insert into record_numbering_scheme (tenant_id, project_id, series, pattern, sequence_scope, version, reason, created_by)
           values ('${TENANT}', '${PROJECT}', 'AI', 'A-{ORG}-{SEQ:4}', 'originator_org', 1, 'x', '${USER}')`,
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
        await numbering.allocateNumber(tx, { projectId: PROJECT, series: 'WIR' });
        throw new Error('the record insert failed');
      }),
    ).rejects.toThrow('the record insert failed');

    await set('WIR', 'W-{ORG}-{SEQ:4}', 0, 'originator_org');

    expect(await issuedOf('WIR')).toEqual([]);
    expect((await allocate('WIR', { originatorCode: 'MEC' })).formatted).toBe('W-MEC-0001');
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
  const holdIssue = async (series: string) => {
    const { gate, release } = held();
    let issued: () => void = () => undefined;
    const hasNumber = new Promise<void>((resolve) => {
      issued = resolve;
    });
    const issue = database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
      const number = await numbering.allocateNumber(tx, { projectId: PROJECT, series });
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
    const { issue, release } = await holdIssue('CAPA');
    const change = reason(set('CAPA', 'C-{ORG}-{SEQ:4}', 0, 'originator_org'));
    await untilQueued();
    release();

    await issue;
    expect(await change).toBe(NUMBERING_ERROR_REASONS.schemeFrozen);
    expect(await versionsOf('CAPA')).toEqual([]);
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
    await set('SNAG', 'C-{ORG}-{SEQ:3}', 0, 'originator_org');

    expect(await reason(allocate('SNAG'))).toBe(NUMBERING_ERROR_REASONS.valueMissing);
    expect((await allocate('SNAG', { originatorCode: 'MEC' })).formatted).toBe('C-MEC-001');
    expect((await allocate('SNAG', { originatorCode: 'ARC' })).formatted).toBe('C-ARC-001');
    expect((await allocate('SNAG', { originatorCode: 'MEC' })).formatted).toBe('C-MEC-002');
  });

  it('counts per type and discipline, gap-free under concurrency', async () => {
    await set('DWG', '{TYPE}-{DISC}-{SEQ:4}', 0, 'project_type_discipline');
    const issue = (disciplineCode: string) =>
      allocate('DWG', { typeCode: 'SD', disciplineCode }).then((number) => number.formatted);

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
