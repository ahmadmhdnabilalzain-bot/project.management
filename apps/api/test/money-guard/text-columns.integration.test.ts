import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMigratedPostgres, type MigratedPostgres } from '../support/migrated-postgres.js';
import {
  findWritableTextColumns,
  TEXT_COLUMN_DECLARATIONS,
  UNDECLARED_PENDING,
} from '../support/money-text-columns.js';
import { PINNED_PENDING } from '../support/money-text-columns.pinned.js';

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

describe('money guard coverage of free-text columns', () => {
  it('has a decision for every text column a client can write on a WSH, GRT or TND table', async () => {
    const columns = await findWritableTextColumns(postgres.adminPool);
    const decided = new Set([...Object.keys(TEXT_COLUMN_DECLARATIONS), ...UNDECLARED_PENDING]);

    expect(columns.filter((column) => !decided.has(column))).toEqual([]);
  });

  it('lists no column that is gone, declared twice, or added to the pending list', async () => {
    const columns = new Set(await findWritableTextColumns(postgres.adminPool));
    const listed = [...Object.keys(TEXT_COLUMN_DECLARATIONS), ...UNDECLARED_PENDING];

    expect(listed.filter((column) => !columns.has(column))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('keeps the pending list to the columns that were pinned', () => {
    const pinned = new Set(PINNED_PENDING);
    const pending = new Set(UNDECLARED_PENDING);

    expect(
      {
        added: UNDECLARED_PENDING.filter((column) => !pinned.has(column)),
        removed: PINNED_PENDING.filter((column) => !pending.has(column)),
      },
      'Declare a new column in TEXT_COLUMN_DECLARATIONS instead of adding it to the pending ' +
        'list; a column you have declared leaves both lists.',
    ).toEqual({ added: [], removed: [] });
  });

  it('finds a new writable text column, and ignores what the rule does not cover', async () => {
    await postgres.adminPool.query(
      `create schema money_probe;
       create table money_probe.shared_note (id uuid, body text, tags text[], extra jsonb,
         fixed text);
       create table money_probe.contract_note (body text);
       grant usage on schema money_probe to pm_app;
       grant insert (id, body, tags, extra), update (body) on money_probe.shared_note to pm_app;
       grant insert on money_probe.contract_note to pm_app;`,
    );
    try {
      const columns = await findWritableTextColumns(postgres.adminPool, {
        schema: 'money_probe',
        tableClasses: { shared_note: 'WSH', contract_note: 'CON' },
      });

      expect(columns).toEqual(['shared_note.body', 'shared_note.extra', 'shared_note.tags']);
    } finally {
      await postgres.adminPool.query('drop schema money_probe cascade');
    }
  });
});
