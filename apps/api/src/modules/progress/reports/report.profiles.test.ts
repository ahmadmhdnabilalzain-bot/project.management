import { REPORT_PROFILES, type ProgressReportDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { missingFields, profileOf } from './report.profiles.js';

type Snapshot = ProgressReportDetail['snapshot'];

const root = {
  wbsNodeId: 'root',
  parentId: null,
  plannedBp: 0,
  certifiedBp: 0,
} as Snapshot['nodes'][number];
const identity = {
  project: { code: 'DXB1', name: 'Tower' },
  parties: [
    {
      organisationId: 'o',
      partyType: 'developer',
      nameEn: 'Owner',
      nameAr: null,
      tradeLicenceNo: '1',
    },
  ],
} as const;

const snapshot = (over: Partial<Snapshot> = {}): Snapshot =>
  ({
    nodes: [root, { ...root, wbsNodeId: 'package', parentId: 'root' }],
    points: [{ scopeNodeId: 'root' }],
    sections: { milestones: [{}], certifiedAfterDataDate: [], identity },
    ...over,
  }) as Snapshot;

const GENERIC = profileOf('generic.developer_monthly', 1);
const keys = (found: readonly { field: string }[]) => found.map(({ field }) => field);

describe('what a profile cannot fill from the sealed snapshot', () => {
  it('lists the sections that were not sealed, and no required field of a full report', () => {
    const missing = missingFields(GENERIC, snapshot());

    expect(keys(missing)).toEqual(['daily_report', 'delays', 'photos', 'inspections']);
    expect(missing.some(({ required }) => required)).toBe(false);
  });

  it('counts a certified zero as a value', () => {
    expect(keys(missingFields(GENERIC, snapshot()))).not.toContain('summary.overall');
  });

  it('never takes identity from anywhere but the seal', () => {
    const sections = { milestones: [], certifiedAfterDataDate: [] };

    const missing = missingFields(GENERIC, snapshot({ sections }));

    expect(keys(missing)).toEqual(
      expect.arrayContaining(['project.name', 'project.code', 'project.parties', 'milestones']),
    );
    expect(missing).toContainEqual({ field: 'project.name', required: true });
    expect(missing).toContainEqual({ field: 'milestones', required: false });
  });

  it('misses the licence numbers as soon as one company has none', () => {
    const parties = [...identity.parties, { ...identity.parties[0], tradeLicenceNo: null }];
    const sections = { ...snapshot().sections, identity: { ...identity, parties } };

    expect(keys(missingFields(GENERIC, snapshot({ sections })))).toContain(
      'project.licence_numbers',
    );
  });

  it('requires of no profile a field the platform has no way to fill', () => {
    for (const key of REPORT_PROFILES) {
      const missing = missingFields(profileOf(key), snapshot());

      expect(
        missing.filter(({ required }) => required),
        key,
      ).toEqual([]);
    }
  });

  it('lists the plot and permit the Dubai Municipality report cannot fill yet', () => {
    const dubai = profileOf('dxb.dm.periodic_inspection');

    expect(keys(missingFields(dubai, snapshot()))).toEqual(
      expect.arrayContaining(['project.plot_number', 'project.permit_reference']),
    );
  });

  it('has one unverified profile for each key, and refuses a version it does not hold', () => {
    for (const key of REPORT_PROFILES) {
      expect(profileOf(key, 1).verificationStatus).toBe('template_pending');
      for (const field of profileOf(key, 1).requiredFields) {
        expect(profileOf(key, 1).fields).toContain(field);
      }
    }
    expect(() => profileOf('generic.developer_monthly', 2)).toThrow('generic.developer_monthly v2');
  });
});
