import { describe, expect, it } from 'vitest';
import { AUDIT_GENESIS_HASH, computeEventHash, type AuditChainFields } from './audit-hash.js';
import { ChainVerifier, verifyChain, type StoredAuditRow } from './chain-verifier.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHAIN_LENGTH = 5;

function buildChain(length: number): StoredAuditRow[] {
  const rows: StoredAuditRow[] = [];
  let prevHash = AUDIT_GENESIS_HASH;
  for (let seq = 1; seq <= length; seq += 1) {
    const fields: AuditChainFields = {
      id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
      tenantId: TENANT,
      seq,
      prevHash,
      occurredAt: new Date(Date.UTC(2026, 11, 7, 9, 0, seq)),
      actorType: 'user',
      actorId: '22222222-2222-4222-8222-222222222222',
      actingForId: null,
      action: 'document.approve',
      recordType: 'document',
      recordId: '33333333-3333-4333-8333-333333333333',
      ip: null,
      deviceId: null,
      appVersion: null,
      beforeHash: null,
      afterHash: null,
    };
    const hash = computeEventHash(fields);
    rows.push({ ...fields, hash });
    prevHash = hash;
  }
  return rows;
}

function rowAt(rows: readonly StoredAuditRow[], index: number): StoredAuditRow {
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`no row at index ${String(index)}`);
  }
  return row;
}

function verify(rows: readonly StoredAuditRow[]) {
  const verifier = new ChainVerifier(TENANT);
  const failure = rows.map((row) => verifier.accept(row)).find((result) => result !== undefined);
  return failure ?? { ok: true as const, ...verifier.result() };
}

describe('ChainVerifier', () => {
  it('accepts an intact chain and reports its head', () => {
    const rows = buildChain(CHAIN_LENGTH);

    expect(verify(rows)).toEqual({ ok: true, headSeq: CHAIN_LENGTH, headHash: rows[4]?.hash });
  });

  it('accepts an empty chain with the genesis head', () => {
    expect(verify([])).toEqual({ ok: true, headSeq: 0, headHash: AUDIT_GENESIS_HASH });
  });

  it('detects a modified field', () => {
    const rows = buildChain(CHAIN_LENGTH);
    rows[2] = { ...rowAt(rows, 2), action: 'document.reject' };

    expect(verify(rows)).toEqual({ brokenAtSeq: 3, reason: 'hash_mismatch' });
  });

  it('detects a modified field whose hash was recomputed, at the next row', () => {
    const rows = buildChain(CHAIN_LENGTH);
    const forged = { ...rowAt(rows, 2), action: 'document.reject' };
    rows[2] = { ...forged, hash: computeEventHash(forged) };

    expect(verify(rows)).toEqual({ brokenAtSeq: 4, reason: 'prev_hash_mismatch' });
  });

  it('detects a deleted row as a seq gap', () => {
    const rows = buildChain(CHAIN_LENGTH).filter((row) => row.seq !== 3);

    expect(verify(rows)).toEqual({ brokenAtSeq: 3, reason: 'seq_gap' });
  });

  it('detects a deleted first row', () => {
    const rows = buildChain(CHAIN_LENGTH).slice(1);

    expect(verify(rows)).toEqual({ brokenAtSeq: 1, reason: 'seq_gap' });
  });

  it('detects reordered rows', () => {
    const rows = buildChain(CHAIN_LENGTH);
    const reordered = [rows[0], rows[2], rows[1], rows[3], rows[4]] as StoredAuditRow[];

    expect(verify(reordered)).toEqual({ brokenAtSeq: 2, reason: 'seq_gap' });
  });

  it('detects rows swapped together with their seq numbers', () => {
    const rows = buildChain(CHAIN_LENGTH);
    const second = rowAt(rows, 1);
    const third = rowAt(rows, 2);
    const swapped = [
      rows[0],
      { ...third, seq: 2 },
      { ...second, seq: 3 },
      rows[3],
      rows[4],
    ] as StoredAuditRow[];

    expect(verify(swapped)).toEqual({ brokenAtSeq: 2, reason: 'prev_hash_mismatch' });
  });

  it('detects a row from another tenant', () => {
    const rows = buildChain(CHAIN_LENGTH);
    rows[1] = { ...rowAt(rows, 1), tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };

    expect(verify(rows)).toEqual({ brokenAtSeq: 2, reason: 'tenant_mismatch' });
  });

  it('can resume from a trusted predecessor', () => {
    const rows = buildChain(CHAIN_LENGTH);
    const verifier = new ChainVerifier(TENANT, {
      nextSeq: 3,
      prevHash: rowAt(rows, 1).hash,
    });

    const failures = rows.slice(2).map((row) => verifier.accept(row));

    expect(failures.every((failure) => failure === undefined)).toBe(true);
    expect(verifier.result().headSeq).toBe(CHAIN_LENGTH);
  });
});

/**
 * A stand-in for the tenant transaction that serves the rows page by page, in the
 * order the verifier asks. It records each requested page size.
 */
function fakeTransaction(rows: readonly StoredAuditRow[]) {
  const limits: number[] = [];
  let cursor = 0;
  const builder = {
    from: () => builder,
    where: () => builder,
    orderBy: () => builder,
    limit: (size: number) => {
      limits.push(size);
      const page = rows.slice(cursor, cursor + size);
      cursor += size;
      return Promise.resolve(page);
    },
  };
  const transaction = { select: () => builder } as unknown as TenantTransaction;
  return { transaction, limits };
}

describe('ChainVerifier tenant normalisation', () => {
  it('accepts an uppercase tenant id for rows stored in lowercase', () => {
    const rows = buildChain(CHAIN_LENGTH);
    const verifier = new ChainVerifier(TENANT.toUpperCase());

    expect(rows.map((row) => verifier.accept(row)).every((f) => f === undefined)).toBe(true);
    expect(verifier.result().headSeq).toBe(CHAIN_LENGTH);
  });
});

describe('verifyChain', () => {
  it('reports an intact chain for an uppercase tenant id', async () => {
    const rows = buildChain(CHAIN_LENGTH);
    const { transaction } = fakeTransaction(rows);

    const outcome = await verifyChain(transaction, TENANT.toUpperCase());

    expect(outcome).toEqual({ ok: true, headSeq: CHAIN_LENGTH, headHash: rows[4]?.hash });
  });

  it('logs the normalised tenant id', async () => {
    const entries: Record<string, unknown>[] = [];
    const logger = {
      info: (entry: Record<string, unknown>) => entries.push(entry),
      error: (entry: Record<string, unknown>) => entries.push(entry),
    };

    await verifyChain(fakeTransaction(buildChain(2)).transaction, TENANT.toUpperCase(), { logger });

    expect(entries[0]?.['tenantId']).toBe(TENANT);
  });

  it('reads across page boundaries and reports the real head', async () => {
    const rows = buildChain(7);
    const { transaction, limits } = fakeTransaction(rows);

    const outcome = await verifyChain(transaction, TENANT, { pageSize: 3 });

    expect(outcome).toEqual({ ok: true, headSeq: 7, headHash: rows[6]?.hash });
    // Pages of 3, 3, then 1 (short page ends the loop).
    expect(limits).toEqual([3, 3, 3]);
  });

  it('asks for one more page when the chain ends exactly on a page boundary', async () => {
    const { transaction, limits } = fakeTransaction(buildChain(6));

    const outcome = await verifyChain(transaction, TENANT, { pageSize: 3 });

    expect(outcome.ok).toBe(true);
    expect(limits).toEqual([3, 3, 3]);
  });

  it('detects a break that sits in the second page', async () => {
    const rows = buildChain(7);
    rows[4] = { ...rowAt(rows, 4), action: 'document.reject' };

    const outcome = await verifyChain(fakeTransaction(rows).transaction, TENANT, { pageSize: 3 });

    expect(outcome).toEqual({ ok: false, brokenAtSeq: 5, reason: 'hash_mismatch' });
  });
});
