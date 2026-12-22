import { describe, expect, it } from 'vitest';
import type { ChangePersonRequest } from './roster.contract.js';
import { type OnSiteState, takesOffSite } from './roster.on-site.js';

const TODAY = '2026-06-15';
const onSite: OnSiteState = { status: 'active', fromDate: '2026-01-05', toDate: null };

describe('takesOffSite', () => {
  it.each<[string, ChangePersonRequest]>([
    ['back to planned', { status: 'planned' }],
    ['a first day after today', { fromDate: '2026-06-16' }],
    ['today as the last day', { toDate: TODAY }],
    ['a last day already past', { toDate: '2026-06-14' }],
  ])('refuses %s for someone on site', (_name, change) => {
    expect(takesOffSite(onSite, change, TODAY)).toBe(true);
  });

  it.each<[string, ChangePersonRequest]>([
    ['another trade', { tradeCode: 'plumber' }],
    ['a later last day', { toDate: '2026-06-16' }],
    ['no last day', { toDate: null }],
    ['a first day up to today', { fromDate: TODAY }],
    ['staying active', { status: 'active' }],
  ])('allows %s', (_name, change) => {
    expect(takesOffSite(onSite, change, TODAY)).toBe(false);
  });

  it('keeps a last day of today that is already there', () => {
    const lastDay = { ...onSite, toDate: TODAY };

    expect(takesOffSite(lastDay, { toDate: TODAY, tradeCode: 'mason' }, TODAY)).toBe(false);
  });

  it.each<[string, OnSiteState]>([
    ['planned', { ...onSite, status: 'planned' }],
    ['not yet started', { ...onSite, fromDate: '2026-07-01' }],
    ['past its last day', { ...onSite, toDate: '2026-06-01' }],
  ])('leaves an assignment that is %s to worker:edit', (_name, current) => {
    expect(takesOffSite(current, { status: 'planned', toDate: TODAY }, TODAY)).toBe(false);
  });
});
