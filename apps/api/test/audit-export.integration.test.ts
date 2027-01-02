import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeEventHash, type AuditChainFields } from '../src/platform/audit/audit-hash.js';
import { exportChain, type ExportedEntry } from '../src/platform/audit/export-chain.js';
import { startAuditHarness, type AuditHarness } from './support/audit-harness.js';
import { randomUUID } from 'node:crypto';

const ENTRIES = 5;
const PAGE = 2;

let harness: AuditHarness;

beforeAll(async () => {
  harness = await startAuditHarness();
});

afterAll(async () => {
  await harness.stop();
});

const chainOf = async (count = ENTRIES): Promise<string> => {
  const tenantId = randomUUID();
  await harness.appendEvents(tenantId, count);
  return tenantId;
};

const exported = async (tenantId: string, afterSeq = 0) => {
  const lines: ExportedEntry[] = [];
  const result = await exportChain(harness.auditor, tenantId, {
    afterSeq,
    pageSize: PAGE,
    write: (entry) => {
      lines.push(entry);
      return Promise.resolve();
    },
  });
  return { lines, result };
};

/** What a receiving system computes from a line alone, to know it was not changed on the way. */
const recomputed = (line: ExportedEntry): string =>
  computeEventHash({
    id: line.id,
    tenantId: line.tenant_id,
    seq: line.seq,
    prevHash: line.prev_hash,
    occurredAt: new Date(line.occurred_at),
    actorType: line.actor_type,
    actorId: line.actor_id,
    actingForId: line.acting_for_id,
    action: line.action,
    recordType: line.record_type,
    recordId: line.record_id,
    ip: line.ip,
    deviceId: line.device_id,
    appVersion: line.app_version,
    beforeHash: line.before_hash,
    afterHash: line.after_hash,
  } satisfies AuditChainFields);

describe('exporting the audit chain', () => {
  it('writes every entry once, in order, each checkable by itself', async () => {
    const tenantId = await chainOf();

    const { lines, result } = await exported(tenantId);

    expect(lines.map((line) => line.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(lines.map(recomputed)).toEqual(lines.map((line) => line.hash));
    expect(lines.slice(1).map((line) => line.prev_hash)).toEqual(
      lines.slice(0, -1).map((line) => line.hash),
    );
    expect(result).toEqual({ written: ENTRIES, lastSeq: ENTRIES, broken: null });
  });

  it('goes on from where the last run stopped', async () => {
    const tenantId = await chainOf();

    const { lines, result } = await exported(tenantId, 3);

    expect(lines.map((line) => line.seq)).toEqual([4, 5]);
    expect(result).toEqual({ written: 2, lastSeq: 5, broken: null });
    expect((await exported(tenantId, 5)).result).toEqual({ written: 0, lastSeq: 5, broken: null });
  });

  it("never holds another tenant's entries", async () => {
    const [mine] = [await chainOf(2), await chainOf(3)];

    const { lines } = await exported(mine);

    expect(lines.map((line) => line.tenant_id)).toEqual([mine, mine]);
  });

  it('says that the chain is broken, and still hands over what is there', async () => {
    const tenantId = await chainOf();
    await harness.tamper([
      [`update audit_event set action = 'x.y' where tenant_id = $1 and seq = 3`, [tenantId]],
    ]);

    const { lines, result } = await exported(tenantId);

    expect(lines).toHaveLength(ENTRIES);
    expect(result.broken).toEqual({ brokenAtSeq: 3, reason: 'hash_mismatch' });
  });

  it('says that entries the last run saw are gone', async () => {
    const tenantId = await chainOf();
    await harness.tamper([
      [`delete from audit_event where tenant_id = $1 and seq > 3`, [tenantId]],
    ]);

    const { lines, result } = await exported(tenantId, ENTRIES);

    expect(lines).toEqual([]);
    expect(result.broken).toEqual({ brokenAtSeq: ENTRIES, reason: 'missing_predecessor' });
  });
});

describe('the audit:export command', () => {
  interface Run {
    readonly code: unknown;
    readonly stdout: string;
    readonly stderr: string;
  }
  const run = (args: string[]): Promise<Run> =>
    promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/platform/audit/cli/export-chain.ts', ...args],
      {
        env: {
          PATH: process.env['PATH'] ?? '',
          NODE_ENV: 'test',
          DEPLOYMENT_PROFILE: 'local',
          AUDIT_VERIFY_DATABASE_URL: harness.auditorUrl,
        },
      },
    ).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: unknown) => error as Run,
    );

  it('puts nothing but entries on standard output', async () => {
    const tenantId = await chainOf(3);

    const { code, stdout, stderr } = await run([tenantId, '--after', '1']);

    expect(code).toBe(0);
    const lines = stdout.trimEnd().split('\n');
    expect(lines.map((line) => (JSON.parse(line) as ExportedEntry).seq)).toEqual([2, 3]);
    expect(stderr).toContain('"lastSeq":3');
  });

  it('fails on a broken chain', async () => {
    const tenantId = await chainOf(3);
    await harness.tamper([
      [`update audit_event set action = 'x.y' where tenant_id = $1 and seq = 2`, [tenantId]],
    ]);

    const { code, stderr } = await run([tenantId]);

    expect(code).toBe(1);
    expect(stderr).toContain('"brokenAtSeq":2');
  });

  // A mistyped id must not look like a quiet day.
  it.each([
    ['a tenant with no entry', [randomUUID()]],
    ['no tenant', []],
    ['an id that is none', ['abc']],
    ['a position that is none', [randomUUID(), '--after', '-1']],
    ['a position without a number', [randomUUID(), '--after']],
    ['an argument it does not know', [randomUUID(), '--since', '4']],
  ])('refuses %s', async (_name, args) => {
    const { code, stdout } = await run(args);

    expect(code).toBe(2);
    expect(stdout).toBe('');
  });
});
