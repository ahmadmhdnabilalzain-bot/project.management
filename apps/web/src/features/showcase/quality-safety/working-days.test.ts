/** Nothing of the site falls on a day off, on whichever weekday the demo is opened. */
import { describe, expect, it } from 'vitest';
import quality from 'demo-seed:22-provisional-quality.yaml';
import safety from 'demo-seed:28-provisional-safety.yaml';
import { dayFrom } from '../seed';
import { parseQuality, parseSafety } from './records';
import {
  inspectionsOnWorkingDays,
  isDayOff,
  PRESENT_ON_SITE,
  qualityOnWorkingDays,
  safetyOnWorkingDays,
} from './working-days';

/** One of each weekday, and the turn of a year. */
const DAYS = [0, 1, 2, 3, 4, 5, 6].map((offset) => dayFrom('2026-12-28', offset));

describe('working days', () => {
  it.each(DAYS)('keeps_every_record_off_a_day_off_when_opened_on_%s', (today) => {
    const moved = qualityOnWorkingDays(parseQuality(quality), today);
    const site = safetyOnWorkingDays(parseSafety(safety), today);
    const inspections = inspectionsOnWorkingDays(parseQuality(quality).register.inspections, today);

    const siteDays = [
      ...moved.register.pours.map((each) => each.cast_day),
      ...moved.register.snags.map((each) => each.logged_day),
      ...site.permits.map((each) => each.start_day),
      ...site.toolbox_talks.map((each) => each.day),
      ...site.observations.map((each) => each.raised_day),
      ...site.incidents.map((each) => each.day),
    ];
    const officeDays = [
      ...moved.ncrs.map((each) => each.raised_day),
      ...inspections.flatMap((each) => each.scheduled_day ?? []),
    ];

    expect(siteDays.filter((day) => isDayOff(dayFrom(today, day), 'site'))).toEqual([]);
    expect(officeDays.filter((day) => isDayOff(dayFrom(today, day), 'office'))).toEqual([]);
    for (const each of inspections) {
      if (each.scheduled_day !== null) {
        expect(each.requested_day).toBeLessThan(each.scheduled_day);
      }
    }
    // Within a series a later number is never asked for earlier.
    const series = parseQuality(quality).register.inspections;
    for (const prefix of ['WIR-', 'MIR-']) {
      const asked = inspectionsOnWorkingDays(
        series.filter((each) => each.number.startsWith(prefix)),
        today,
      )
        .sort((a, b) => a.number.localeCompare(b.number))
        .map((each) => each.requested_day);
      expect(asked).toEqual([...asked].sort((a, b) => a - b));
    }
    const attended = new Map<string, number>();
    for (const talk of site.toolbox_talks) {
      const key = `${talk.company} ${String(talk.day)}`;
      attended.set(key, (attended.get(key) ?? 0) + talk.attendees);
      expect(attended.get(key)).toBeLessThanOrEqual(PRESENT_ON_SITE[talk.company] ?? 0);
    }
    const numbered = [...moved.ncrs].sort((a, b) => a.ref.localeCompare(b.ref));
    expect(numbered.map((each) => each.raised_day)).toEqual(
      numbered.map((each) => each.raised_day).sort((a, b) => a - b),
    );
  });
});
