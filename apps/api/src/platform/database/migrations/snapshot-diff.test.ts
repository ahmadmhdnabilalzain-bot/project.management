import { describe, expect, it } from 'vitest';
import { tablesTouchedByStatements } from './draft-tables.js';
import type { Snapshot } from './renumber.js';
import { compareToLatestSnapshot } from './snapshot-diff.js';

const snapshot = (
  tables: Record<string, unknown>,
  rest: Record<string, unknown> = {},
): Snapshot => ({
  id: 'a',
  prevId: 'b',
  version: '7',
  dialect: 'postgresql',
  tables,
  enums: {},
  ...rest,
});

const columnA = { columns: { id: { name: 'id', type: 'uuid' } } };
const columnB = {
  columns: { id: { name: 'id', type: 'uuid' }, extra: { name: 'extra', type: 'text' } },
};

describe('compareToLatestSnapshot', () => {
  const latest = snapshot({ 'public.users': columnA, 'public.projects': columnA });

  it('ignores a table that a draft owns, however it differs', () => {
    const current = snapshot({
      'public.users': columnA,
      'public.projects': columnA,
      'public.person_data_key': columnB,
    });

    expect(compareToLatestSnapshot(current, latest, new Set(['public.person_data_key']))).toEqual(
      [],
    );
  });

  it('ignores a draft-owned table that changed in an existing table too', () => {
    const current = snapshot({ 'public.users': columnB, 'public.projects': columnA });

    expect(compareToLatestSnapshot(current, latest, new Set(['public.users']))).toEqual([]);
  });

  it('still fails for a table that changed with no draft, and names it', () => {
    const current = snapshot({ 'public.users': columnB, 'public.projects': columnA });

    const problems = compareToLatestSnapshot(current, latest, new Set());

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('public.users');
  });

  it('still fails for a new table that no draft covers, even when another table has a draft', () => {
    const current = snapshot({
      'public.users': columnA,
      'public.projects': columnA,
      'public.person_data_key': columnA,
      'public.other_new': columnA,
    });

    const problems = compareToLatestSnapshot(current, latest, new Set(['public.person_data_key']));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('public.other_new');
  });

  it('still fails for a table that disappeared from the TS schema with no draft', () => {
    const current = snapshot({ 'public.users': columnA });

    expect(compareToLatestSnapshot(current, latest, new Set())[0]).toContain('public.projects');
  });

  it('fails, naming it, when a draft names a table that is not in the TS schema', () => {
    const current = snapshot({ 'public.users': columnA, 'public.projects': columnA });

    const problems = compareToLatestSnapshot(current, latest, new Set(['public.ghost_table']));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('public.ghost_table');
    expect(problems[0]).toContain('not in the TS schema');
  });

  it('keeps the strict comparison when there are no drafts: equal snapshots match, any difference fails', () => {
    expect(
      compareToLatestSnapshot(
        snapshot({ 'public.users': columnA, 'public.projects': columnA }),
        latest,
        new Set(),
      ),
    ).toEqual([]);
    expect(
      compareToLatestSnapshot(
        snapshot({ 'public.users': columnA, 'public.projects': columnB }),
        latest,
        new Set(),
      ),
    ).not.toEqual([]);
  });

  it('compares everything outside the tables exactly, drafts or not', () => {
    const current = snapshot(
      { 'public.users': columnA, 'public.projects': columnA },
      { enums: { 'public.status': {} } },
    );

    expect(compareToLatestSnapshot(current, latest, new Set(['public.users']))[0]).toContain(
      'outside their tables',
    );
  });

  it('ignores the snapshot ids', () => {
    expect(
      compareToLatestSnapshot({ ...latest, id: 'other', prevId: 'else' }, latest, new Set()),
    ).toEqual([]);
  });
});

describe('tablesTouchedByStatements', () => {
  it.each([
    ['CREATE TABLE "person_data_key" (id uuid)', ['public.person_data_key']],
    ['create table person_data_key (id uuid)', ['public.person_data_key']],
    ['CREATE TABLE IF NOT EXISTS public.person_data_key (id uuid)', ['public.person_data_key']],
    ['ALTER TABLE "public"."users" ADD COLUMN x int', ['public.users']],
    ['alter table only users add column x int', ['public.users']],
    ['ALTER TABLE IF EXISTS "Mixed" DROP COLUMN x', ['public.Mixed']],
    ['ALTER  TABLE\n  other . things ENABLE ROW LEVEL SECURITY', ['other.things']],
  ])('finds the table in %j', (statement, expected) => {
    expect([...tablesTouchedByStatements([statement])]).toEqual(expected);
  });

  it('collects every table over several statements, once each', () => {
    const tables = tablesTouchedByStatements([
      'CREATE TABLE "a" (id uuid)',
      'ALTER TABLE "a" ADD CONSTRAINT x CHECK (true)',
      'ALTER TABLE "b" ENABLE ROW LEVEL SECURITY',
    ]);

    expect([...tables].sort()).toEqual(['public.a', 'public.b']);
  });

  it('does not count statements that only mention a table', () => {
    expect(
      tablesTouchedByStatements([
        'CREATE INDEX "i" ON "users" USING btree ("id")',
        'CREATE POLICY "p" ON "users" AS PERMISSIVE FOR ALL TO "pm_app" USING (true)',
        'GRANT SELECT ON "users" TO "pm_app"',
        'DROP TABLE "users"',
      ]).size,
    ).toBe(0);
  });
});
