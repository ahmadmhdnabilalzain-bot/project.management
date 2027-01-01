import qualitySeed from 'demo-seed:22-provisional-quality.yaml';
import dailySeed from 'demo-seed:29-provisional-daily-reports.yaml';
import { describe, expect, it } from 'vitest';
import { picturesOf, SITE_RECORD_PICTURES } from './site-record-pictures';

const inspections = (
  qualitySeed as {
    provisional_quality_register: { inspections: { number: string; floor: string }[] };
  }
).provisional_quality_register.inspections;
const reports = (
  dailySeed as {
    provisional_daily_reports: { reports: { number: string; work: { floor: string }[] }[] };
  }
).provisional_daily_reports.reports;

const files = import.meta.glob('./pictures/site-*.webp');

/** The floors a record is about; `undefined` when there is no such record. */
const floorsOf = (record: string) =>
  reports.find((r) => r.number === record)?.work.map((w) => w.floor) ??
  inspections.filter((i) => i.number === record).map((i) => i.floor);

describe('the pictures of the site records', () => {
  it('are_eight_each_with_its_file', () => {
    const named = Object.values(SITE_RECORD_PICTURES).map((p) => `./pictures/${p.file}.webp`);
    expect(named).toHaveLength(8);
    expect(named.sort()).toEqual(Object.keys(files).sort());
  });

  it.each(Object.values(SITE_RECORD_PICTURES))(
    'puts_$file_only_on_records_of_its_floor',
    ({ floor, records }) => {
      for (const record of records) {
        expect(floorsOf(record), record).toContain(floor);
      }
    },
  );

  it('gives_a_record_without_a_picture_none', () => {
    expect(picturesOf('WIR-LH-183')).toEqual(['blockworkWall']);
    expect(picturesOf('WIR-LH-161')).toEqual([]);
  });
});
