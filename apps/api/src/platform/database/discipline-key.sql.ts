/**
 * `disciplineKey` of `@pm/policy` for queries, so that a list, a count and the single-record check
 * read one discipline the same way. `btrim` takes spaces only, which is enough: no stored code can
 * hold other white space.
 */
import { disciplineKey } from '@pm/policy';
import { inArray, notInArray, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

const keyOf = (column: AnyPgColumn): SQL => sql`upper(btrim(${column}))`;

export const sameDiscipline = (column: AnyPgColumn, code: string): SQL =>
  sql`${keyOf(column)} = ${disciplineKey(code)}`;

export const inDisciplines = (column: AnyPgColumn, codes: readonly string[]): SQL =>
  inArray(keyOf(column), codes.map(disciplineKey));

export const notInDisciplines = (column: AnyPgColumn, codes: readonly string[]): SQL =>
  notInArray(keyOf(column), codes.map(disciplineKey));
