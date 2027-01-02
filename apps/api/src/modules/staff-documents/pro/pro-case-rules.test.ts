import { PRO_CASE_COMMANDS, PRO_CASE_STATUSES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  defaultAction,
  defaultTargetDate,
  isLive,
  needsRenewal,
  TRANSITIONS,
} from './pro-case-rules.js';

describe('the moves of a case', () => {
  it('leaves a closed case as it is', () => {
    for (const command of PRO_CASE_COMMANDS) {
      expect(TRANSITIONS[command].from.filter((status) => !isLive(status))).toEqual([]);
    }
    expect(PRO_CASE_STATUSES.filter((status) => !isLive(status))).toEqual([
      'completed',
      'cancelled',
    ]);
  });

  it('asks a reason to block or cancel, and only the company cancels', () => {
    expect(PRO_CASE_COMMANDS.filter((command) => TRANSITIONS[command].needsNote)).toEqual([
      'block',
      'cancel',
    ]);
    expect(PRO_CASE_COMMANDS.filter((command) => TRANSITIONS[command].by === 'company')).toEqual([
      'cancel',
    ]);
  });
});

describe('the defaults of a new case', () => {
  it.each([
    ['P-EID', 'identity', 'person', 'renew_emirates_id'],
    ['P-PASSPORT', 'identity', 'person', 'other'],
    ['P-RIGGER', 'competency', 'person', 'renew_certificate'],
    ['O-TRADE', 'registration', 'company', 'renew_trade_licence'],
    ['O-DCD', 'registration', 'company', 'renew_company_document'],
  ])('asks for %s what renews it', (code, domain, subjectKind, action) => {
    expect(defaultAction({ code, domain, subjectKind })).toBe(action);
  });

  it('wants a renewed paper for a renewal only', () => {
    expect(needsRenewal('renew_certificate')).toBe(true);
    expect(needsRenewal('other')).toBe(false);
    expect(needsRenewal('new_application')).toBe(false);
  });

  it('aims two weeks before the paper expires, and at nothing without a date', () => {
    expect(defaultTargetDate('2027-03-10')).toBe('2027-02-24');
    expect(defaultTargetDate(null)).toBeNull();
  });
});
