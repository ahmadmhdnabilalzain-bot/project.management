import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Design 03 section 2.2, layer 2: the database does not hide a draft report from another company,
 * the repository does. So no other code may name the tables of the report family.
 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const MAY_NAME_THE_TABLES = [
  // What a company reads, and what the engine and the lock job do by id.
  'modules/site/reports/report.repository.ts',
  'modules/site/reports/report.engine.repository.ts',
  // Declare the tables; they read no row.
  'platform/database/schema/',
  'modules/site/site.table-classes.ts',
];

const NAMES_A_TABLE =
  /\b(dailySiteReports|dsr(Sections|WorkLines|EquipmentLines|Hindrances|WeatherSummaries|ManpowerLines|Evidence)|daily_site_reports|dsr_(sections|work_lines|equipment_lines|hindrances|weather_summaries|manpower_lines|evidence))\b/;

/** A comment may name a table: only code reads one. */
const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

const readers = (files: readonly string[], read: (file: string) => string): string[] =>
  files.filter(
    (file) =>
      !MAY_NAME_THE_TABLES.some((allowed) => file.startsWith(allowed)) &&
      NAMES_A_TABLE.test(code(read(file))),
  );

describe('the tables of the daily report', () => {
  const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => relative(SRC, join(SRC, file)).split(sep).join('/'));

  it('are named by the repository alone', () => {
    expect(sources).toContain('modules/site/reports/report.repository.ts');
    expect(readers(sources, (file) => readFileSync(join(SRC, file), 'utf8'))).toEqual([]);
  });

  it('finds a query that goes around the repository', () => {
    const elsewhere = 'modules/site/reports/report.describe.ts';
    expect(readers([elsewhere], () => 'select * from dsr_work_lines')).toEqual([elsewhere]);
    expect(readers([elsewhere], () => 'tx.select().from(dailySiteReports)')).toEqual([elsewhere]);
  });
});
