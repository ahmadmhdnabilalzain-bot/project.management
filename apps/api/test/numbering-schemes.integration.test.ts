import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import {
  NUMBERING_ERROR_REASONS,
  NumberingError,
  NumberingService,
} from '../src/platform/numbering/index.js';
import { NumberingSchemeService } from '../src/platform/numbering/numbering-scheme.service.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// P-NUM: stored number patterns, their freeze at the first issued number, and scoped counters.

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
) => schemes.set(caller, PROJECT, series, ifMatch, { pattern, sequenceScope });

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

const storedPattern = async (series: string) => {
  const { rows } = await postgres.adminPool.query<{ pattern: string }>(
    `select pattern from record_numbering_scheme where series = $1`,
    [series],
  );
  return rows[0]?.pattern;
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
    expect(await storedPattern('TMT')).toBe('T-{SEQ:4}');
  });

  it('is changed by the main contractor only', async () => {
    const other = { ...caller, orgId: CONSULTANT };
    expect(
      await reason(
        schemes.set(other, PROJECT, 'LTR', 0, {
          pattern: 'L-{SEQ:4}',
          sequenceScope: 'project_type',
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

describe('the freeze at the first issued number', () => {
  it('refuses a change and a first pattern once a number exists', async () => {
    const stored = await set('EI', 'EI-{SEQ:4}');
    await allocate('EI');
    await allocate('AI');

    expect(await reason(set('EI', 'X-{SEQ:4}', stored.rowVersion))).toBe(
      NUMBERING_ERROR_REASONS.schemeFrozen,
    );
    expect(await reason(set('AI', 'X-{SEQ:4}'))).toBe(NUMBERING_ERROR_REASONS.schemeFrozen);
    expect((await schemes.get(caller, PROJECT, 'EI')).isFrozen).toBe(true);
  });

  it('is enforced by the database, not only the service', async () => {
    await set('PRM', 'PRM-{SEQ:4}');
    await allocate('PRM');

    await expect(
      inProject((tx) =>
        tx.execute(`update record_numbering_scheme set pattern = 'Z-{SEQ:4}' where series = 'PRM'`),
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'record_numbering_scheme_frozen' } });
  });

  it('lifts when the only allocation rolls back', async () => {
    await expect(
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
        await numbering.allocateNumber(tx, { projectId: PROJECT, series: 'WIR' });
        throw new Error('the record insert failed');
      }),
    ).rejects.toThrow('the record insert failed');

    await set('WIR', 'W-{SEQ:4}');

    expect((await allocate('WIR')).formatted).toBe('W-0001');
  });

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

  it('a change that arrives while the first number is being issued is refused', async () => {
    const { gate, release } = held();
    let issued: () => void = () => undefined;
    const hasNumber = new Promise<void>((resolve) => {
      issued = resolve;
    });
    const issue = database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
      const number = await numbering.allocateNumber(tx, { projectId: PROJECT, series: 'NCR' });
      issued();
      await gate;
      return number;
    });
    await hasNumber;
    const change = reason(set('NCR', 'N-{SEQ:4}'));
    await untilQueued();
    release();

    expect((await issue).formatted).toBe('NCR-AZR-0001');
    expect(await change).toBe(NUMBERING_ERROR_REASONS.schemeFrozen);
    expect(await storedPattern('NCR')).toBeUndefined();
  });

  it('a first number that arrives while the pattern is being changed uses the new pattern', async () => {
    const { gate, release } = held();
    let written: () => void = () => undefined;
    const hasWritten = new Promise<void>((resolve) => {
      written = resolve;
    });
    const change = inProject(async (tx) => {
      await tx.execute(
        `insert into record_numbering_scheme (tenant_id, project_id, series, pattern, sequence_scope, created_by, updated_by)
         values ('${TENANT}', '${PROJECT}', 'MIR', 'M-{SEQ:4}', 'project_type', '${USER}', '${USER}')`,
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
  });
});

describe('scoped sequences', () => {
  it('counts per originating organisation and consumes nothing when a code is missing', async () => {
    await set('CAPA', 'C-{ORG}-{SEQ:3}', 0, 'originator_org');

    expect(await reason(allocate('CAPA'))).toBe(NUMBERING_ERROR_REASONS.valueMissing);
    expect((await allocate('CAPA', { originatorCode: 'MEC' })).formatted).toBe('C-MEC-001');
    expect((await allocate('CAPA', { originatorCode: 'ARC' })).formatted).toBe('C-ARC-001');
    expect((await allocate('CAPA', { originatorCode: 'MEC' })).formatted).toBe('C-MEC-002');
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
