import { describe, expect, it } from 'vitest';
import {
  isSecondPerson,
  lineMaterial,
  orderMaterial,
  lineAmountAllowed,
  nextStatus,
  ORDER_STEPS,
  REQUISITION_STEPS,
  supplierRefusal,
} from './purchasing.rules.js';
import { ORDER_STATUSES, REQUISITION_STATUSES } from './vocabulary.js';

describe('the steps of a requisition and an order', () => {
  it('approves only what was submitted', () => {
    expect(nextStatus(REQUISITION_STEPS.approve, 'submitted')).toBe('approved');
    expect(nextStatus(REQUISITION_STEPS.approve, 'draft')).toBeNull();
    expect(nextStatus(REQUISITION_STEPS.cancel, 'approved')).toBeNull();
  });

  it('issues only an approved order, and returns an approved one before it goes out', () => {
    const issuable = ORDER_STATUSES.filter((from) => nextStatus(ORDER_STEPS.issue, from) !== null);
    expect(issuable).toEqual(['approved']);
    expect(nextStatus(ORDER_STEPS.return, 'approved')).toBe('draft');
    expect(nextStatus(ORDER_STEPS.return, 'issued')).toBeNull();
    expect(nextStatus(ORDER_STEPS.cancel, 'cancelled')).toBeNull();
  });

  it('closes an approved requisition and an issued order, and nothing else', () => {
    const closable = <Status>(
      step: Parameters<typeof nextStatus<Status>>[0],
      all: readonly Status[],
    ) => all.filter((from) => nextStatus(step, from) !== null);
    expect(closable(REQUISITION_STEPS.close, REQUISITION_STATUSES)).toEqual(['approved']);
    expect(closable(ORDER_STEPS.close, ORDER_STATUSES)).toEqual(['issued']);
  });
});

describe('the second person', () => {
  it('is none of those who ever wrote or sent it', () => {
    expect(['a', 'b', 'd'].map((user) => isSecondPerson(user, ['a', 'b']))).toEqual([
      false,
      false,
      true,
    ]);
  });
});

describe('a supplier on the day an order goes out', () => {
  const today = '2027-01-02';
  const good = { status: 'approved', licenceExpiresOn: today } as const;

  it('is allowed until the licence has passed its last day', () => {
    expect(supplierRefusal(good, today)).toBeNull();
    expect(supplierRefusal(good, '2027-01-03')).toBe('licence_expired');
    expect(supplierRefusal({ ...good, licenceExpiresOn: null }, today)).toBeNull();
  });

  it('is refused until somebody approved it', () => {
    expect(supplierRefusal({ ...good, status: 'proposed' }, today)).toBe('not_approved');
  });

  it('is refused while suspended or ended', () => {
    expect(supplierRefusal({ ...good, status: 'suspended' }, today)).toBe('suspended');
    expect(supplierRefusal({ ...good, status: 'ended' }, today)).toBe('not_approved');
  });
});

describe('the material hold', () => {
  const approvals = new Map([
    ['steel', true],
    ['tiles', false],
  ]);
  const needing = (submittalId: string | null) => ({ needsMaterialApproval: true, submittalId });

  it('holds a line until it names an approved material', () => {
    const lines = ['steel', 'tiles', 'unknown', null].map(needing);
    expect(lines.map((line) => lineMaterial(line, approvals))).toEqual([
      'approved',
      'held',
      'held',
      'held',
    ]);
  });

  it('holds the order while one line is held, and clears a waived line', () => {
    const waived = { needsMaterialApproval: false, submittalId: 'tiles' };
    expect(lineMaterial(waived, approvals)).toBe('waived');
    expect(orderMaterial([needing('steel'), waived], approvals)).toBe('cleared');
    expect(orderMaterial([needing('steel'), needing(null)], approvals)).toBe('held');
  });
});

describe('the most an order line comes to', () => {
  it('is counted exactly, to the last minor unit', () => {
    expect(lineAmountAllowed('100', 100_000_000_000)).toBe(true);
    expect(lineAmountAllowed('100.001', 100_000_000_000)).toBe(false);
    expect(lineAmountAllowed('999999999', 100_000_000_000)).toBe(false);
  });
});
