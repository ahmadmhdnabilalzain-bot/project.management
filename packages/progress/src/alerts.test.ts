import { describe, expect, it } from 'vitest';
import {
  advanceAlerts,
  type AlertCondition,
  countdown,
  leafConditions,
  type LeafFacts,
  milestoneConditions,
  type OpenAlert,
  projectConditions,
} from './alerts.js';
import { createCalendar } from './calendar.js';
import { growingWorkingDayIndex } from './working-day-index.js';

// 2026-03-02 is a Monday; Saturday and Sunday off.
const calendar = createCalendar({ nonWorkingWeekdays: [0, 6], holidays: [] });

const days = growingWorkingDayIndex(calendar, '2026-01-01').count;

const leaf = (over: Partial<LeafFacts> = {}): LeafFacts => ({
  id: 'l1',
  plannedStart: '2026-03-02',
  plannedFinish: '2026-03-27',
  actualPpm: 0,
  plannedPpm: 0,
  totalFloatDays: null,
  ...over,
});

const rules = (conditions: readonly AlertCondition[]) =>
  conditions.map(({ rule, severity }) => [rule, severity]);

describe('activity.start_late (WE-12)', () => {
  it.each([
    ['2026-03-02', []],
    ['2026-03-03', []],
    ['2026-03-04', [['activity.start_late', 'watch']]],
    ['2026-03-06', [['activity.start_late', 'watch']]],
    ['2026-03-09', [['activity.start_late', 'at_risk']]],
  ])('on %s', (today, expected) => {
    expect(rules(leafConditions(leaf(), today, days))).toEqual(expected);
  });

  it('closes as soon as anything is done', () => {
    expect(leafConditions(leaf({ actualPpm: 1 }), '2026-03-09', days)).toEqual([]);
  });
});

describe('activity.finish_late', () => {
  it('is missed from the day after the planned finish until the leaf is full', () => {
    const late = leaf({ actualPpm: 999_999, plannedPpm: 1_000_000 });

    expect(rules(leafConditions(late, '2026-03-27', days))).toEqual([]);
    expect(leafConditions(late, '2026-03-31', days)).toEqual([
      {
        rule: 'activity.finish_late',
        severity: 'missed',
        subjectId: 'l1',
        facts: { plannedDate: '2026-03-27', workingDaysLate: 2 },
      },
    ]);
    expect(leafConditions({ ...late, actualPpm: 1_000_000 }, '2026-03-31', days)).toEqual([]);
  });
});

describe('activity.float_consumed (WE-11)', () => {
  // 20 working days from 2 to 27 March; 15 points behind is 3 working days.
  const behind = { plannedPpm: 600_000, actualPpm: 450_000 };

  it.each([
    [2, [['activity.float_consumed', 'at_risk']]],
    [3, [['activity.float_consumed', 'at_risk']]],
    [5, []],
    [null, []],
  ])('with a float of %s days', (totalFloatDays, expected) => {
    const facts = leaf({ ...behind, totalFloatDays });

    expect(rules(leafConditions(facts, '2026-03-18', days))).toEqual(expected);
  });

  it('says nothing of a leaf with no float that is not behind', () => {
    const onTime = leaf({ plannedPpm: 100_000, actualPpm: 100_000, totalFloatDays: 0 });

    expect(leafConditions(onTime, '2026-03-04', days)).toEqual([]);
  });
});

describe('milestone rules', () => {
  const milestone = {
    id: 'm1',
    plannedDate: '2026-04-10',
    forecastDate: '2026-04-14',
    certified: false,
  };

  it('is at risk while the forecast is past a plan that has not passed', () => {
    expect(milestoneConditions(milestone, '2026-04-10')).toEqual([
      {
        rule: 'milestone.at_risk',
        severity: 'at_risk',
        subjectId: 'm1',
        facts: { plannedDate: '2026-04-10', forecastDate: '2026-04-14' },
      },
    ]);
  });

  it('is missed the day after its date', () => {
    expect(rules(milestoneConditions(milestone, '2026-04-11'))).toEqual([
      ['milestone.missed', 'missed'],
    ]);
  });

  it.each([
    { ...milestone, certified: true },
    { ...milestone, forecastDate: '2026-04-10' },
    { ...milestone, forecastDate: null },
  ])('raises nothing for %o', (facts) => {
    expect(milestoneConditions(facts, '2026-04-09')).toEqual([]);
  });
});

describe('project.behind', () => {
  it.each([
    [-500, []],
    [-501, [['project.behind', 'at_risk']]],
    [null, []],
  ])('at a variance of %s', (varianceInBp, expected) => {
    expect(rules(projectConditions('p1', varianceInBp))).toEqual(expected);
  });
});

describe('the life of an alert', () => {
  const condition: AlertCondition = {
    rule: 'activity.start_late',
    severity: 'watch',
    subjectId: 'l1',
    facts: {},
  };
  const open: OpenAlert = {
    id: 'a1',
    rule: 'activity.start_late',
    subjectId: 'l1',
    severity: 'watch',
    clearStreak: 0,
    lastCleanOn: null,
  };
  const today = '2026-03-10';

  it('is raised once', () => {
    expect(advanceAlerts([], [condition], today)).toEqual([{ kind: 'raise', condition }]);
    expect(advanceAlerts([open], [condition], today)).toEqual([
      { kind: 'keep', alert: open, condition },
    ]);
  });

  it('says so again when the severity changes', () => {
    const worse = { ...condition, severity: 'at_risk' } as const;

    expect(advanceAlerts([open], [worse], today)).toEqual([
      { kind: 'escalate', alert: open, condition: worse },
    ]);
  });

  it('clears after two clean days, so it does not flap', () => {
    const quietOnce = { ...open, clearStreak: 1, lastCleanOn: '2026-03-09' };

    expect(advanceAlerts([open], [], today)).toEqual([{ kind: 'quiet', alert: open }]);
    expect(advanceAlerts([quietOnce], [], today)).toEqual([{ kind: 'clear', alert: quietOnce }]);
  });

  it('counts a day once, however often it is evaluated', () => {
    const counted = { ...open, clearStreak: 1, lastCleanOn: today };

    expect(advanceAlerts([counted], [], today)).toEqual([]);
  });
});

describe('a severity that goes down', () => {
  it('is kept and not told again', () => {
    const open: OpenAlert = {
      id: 'a1',
      rule: 'activity.start_late',
      subjectId: 'l1',
      severity: 'at_risk',
      clearStreak: 0,
      lastCleanOn: null,
    };
    const lower: AlertCondition = {
      rule: 'activity.start_late',
      severity: 'watch',
      subjectId: 'l1',
      facts: {},
    };

    expect(advanceAlerts([open], [lower], '2026-03-09')).toEqual([
      { kind: 'keep', alert: open, condition: lower },
    ]);
  });
});

describe('the countdown to handover', () => {
  it('counts calendar and working days to the planned date', () => {
    expect(countdown('2026-03-02', '2026-03-16', calendar)).toEqual({
      calendarDays: 14,
      workingDays: 10,
    });
  });

  it('is zero on the day and negative once it is overdue', () => {
    expect(countdown('2026-03-16', '2026-03-16', calendar)).toEqual({
      calendarDays: 0,
      workingDays: 0,
    });
    expect(countdown('2026-03-18', '2026-03-16', calendar)).toEqual({
      calendarDays: -2,
      workingDays: -2,
    });
  });

  it('reads 290 days from the 1st of June 2026 to the 18th of March 2027', () => {
    expect(countdown('2026-06-01', '2027-03-18', calendar).calendarDays).toBe(290);
  });
});
