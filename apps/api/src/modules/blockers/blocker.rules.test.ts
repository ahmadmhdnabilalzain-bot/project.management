import {
  BLOCKER_CAUSE_CLASSES,
  BLOCKER_HISTORY_KINDS,
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_SOURCE_TYPES,
  BLOCKER_STATUSES,
  PARTY_TYPES,
  type PartyType,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import * as schema from '../../platform/database/schema/blockers.values.js';
import { causeOf, dubaiDate, isSameRaise } from './blocker.rules.js';
import { standingOf } from './blocker.visibility.js';

const member = (partyType: PartyType, authorityKind: string | null = null) => ({
  organisationId: 'o',
  partyType,
  status: 'active' as const,
  accessMode: 'user' as const,
  authorityKind,
});

describe('blocker rules', () => {
  const raise = {
    blockedOrgId: 'b',
    reasonCategory: 'other',
    titleEn: 'Crane',
    impactLevel: 'work_stopped',
    source: { kind: 'manual' },
    discipline: 'mep',
  } as unknown as Parameters<typeof isSameRaise>[1];
  // Stored by the version that took the discipline as typed, for exactly the raise above.
  const AS_TYPED = 'b36f0b3ca5445c0d7516113101a7206f52fc5afdcaab76a19088701a2b6da0cd';

  it('knows its own replay by a fingerprint stored before codes were written in upper case', () => {
    expect(isSameRaise(AS_TYPED, raise)).toBe(true);
    expect(isSameRaise(AS_TYPED, { ...raise, discipline: 'civ' })).toBe(false);
  });

  it('dates today by the Emirates calendar', () => {
    expect(dubaiDate(new Date('2026-12-21T19:59:00Z'))).toBe('2026-12-21');
    expect(dubaiDate(new Date('2026-12-21T20:00:00Z'))).toBe('2026-12-22');
  });

  it('gives every party type a cause class, never neutral', () => {
    for (const type of PARTY_TYPES) {
      expect(causeOf(member(type, 'municipality')).causeClass).not.toBe('neutral');
    }
  });

  it('keeps the authority kind, and asks for correction when there is none', () => {
    expect(causeOf(member('authority', 'civil_defence'))).toEqual({
      causeClass: 'authority',
      causeAuthorityKind: 'civil_defence',
    });
    expect(causeOf(member('authority'))).toEqual({
      causeClass: 'unknown',
      causeAuthorityKind: null,
    });
  });

  it('counts a suspended organisation as reading only, and no participation as none', () => {
    expect(standingOf([])).toBeNull();
    expect(standingOf([{ partyType: 'main_contractor', status: 'suspended' }])).toEqual({
      active: false,
      oversees: true,
    });
    // A suspended oversight appointment adds no reach to an active one without it.
    expect(
      standingOf([
        { partyType: 'lead_consultant', status: 'suspended' },
        { partyType: 'enabling_contractor', status: 'active' },
      ]),
    ).toEqual({ active: true, oversees: false });
  });

  it('keeps the database value lists equal to the contract lists', () => {
    expect(schema.BLOCKER_UPDATE_KINDS).toEqual(BLOCKER_HISTORY_KINDS);
    expect(schema.BLOCKER_REASON_VALUES).toEqual(BLOCKER_REASON_CATEGORIES);
    expect(schema.BLOCKER_IMPACT_VALUES).toEqual(BLOCKER_IMPACT_LEVELS);
    expect(schema.BLOCKER_STATUS_VALUES).toEqual(BLOCKER_STATUSES);
    expect(schema.BLOCKER_SOURCE_KIND_VALUES).toEqual(BLOCKER_SOURCE_KINDS);
    expect([...schema.BLOCKER_SOURCE_TYPE_VALUES].sort()).toEqual(
      Object.keys(BLOCKER_SOURCE_TYPES).sort(),
    );
    expect(schema.BLOCKER_CAUSE_VALUES).toEqual(
      BLOCKER_CAUSE_CLASSES.filter((value) => value !== 'neutral'),
    );
  });
});
