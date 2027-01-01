import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import {
  type AnyBriefSectionSource,
  type BriefSectionSource,
  BriefSections,
} from '../../platform/briefs/brief-sections.js';
import { OwnerBriefService } from './owner-brief.service.js';

const principal: Principal = {
  userId: 'user',
  tenantId: 'tenant',
  orgId: 'client',
  partyType: 'developer',
  partyTypeId: 'developer',
  assignments: [
    {
      roleId: 'developer_representative',
      scope: { level: 'project', projectId: 'project' },
      disciplines: 'all',
      locationPrefixes: 'all',
    },
  ],
};

const viewer = { principal, projectId: 'project' };
const query = { topN: 5, lookAheadDays: 14 as const };

const progress = (read: BriefSectionSource<'progress'>['read']) =>
  ({ id: 'progress', permission: 'progress:view', read }) as const;

const nothing = {
  id: 'upcoming_inspections',
  permission: 'wir:view',
  read: () => Promise.resolve(null),
} as const;

function service(...sources: AnyBriefSectionSource[]) {
  const sections = new BriefSections();
  for (const source of sources) sections.register(source);
  const logger = { error: vi.fn() };
  const clock = { now: () => new Date('2027-01-06T08:00:00Z') };
  return { logger, brief: new OwnerBriefService({ sections, clock, logger }) };
}

describe('the owner brief', () => {
  it('prints a section that fails as failed, logs why, and renders the rest', async () => {
    const cause = new Error('the read timed out');
    const { brief, logger } = service(
      nothing,
      progress(() => Promise.reject(cause)),
    );

    const got = await brief.read(viewer, query);

    expect(got.sections).toMatchObject([
      { id: 'progress', widgetId: 'W03', status: 'failed', body: null },
      { id: 'upcoming_inspections', status: 'empty', body: null },
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      { err: cause, sectionId: 'progress', projectId: 'project' },
      expect.any(String),
    );
  });

  it('leaves out a section whose module registered none', async () => {
    const { brief } = service(nothing);

    const got = await brief.read(viewer, query);

    expect(got.sections.map((section) => section.id)).toEqual(['upcoming_inspections']);
    expect(got).toMatchObject({ periodFrom: '2026-12-28', periodTo: '2027-01-06T08:00:00.000Z' });
  });

  it('is refused to a party that is not on the owner side, before anything is read', async () => {
    const read = vi.fn(() => Promise.resolve(null));
    const { brief } = service(progress(read));
    const contractor = { ...principal, partyType: 'contractor' } as const;

    await expect(brief.read({ ...viewer, principal: contractor }, query)).rejects.toMatchObject({
      status: 403,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the cost consultant, who reads every section but is no recipient',
      { partyTypeId: 'cost_consultant' },
    ],
    ['a PMC who lacks the permission of one section', { partyTypeId: 'pmc' }],
  ])('is refused to %s', async (_who, change) => {
    const lacking = { ...nothing, permission: 'client_decision:create' } as const;
    const held = { ...nothing, permission: 'report:view' } as const;
    const source = change.partyTypeId === 'pmc' ? lacking : held;
    const { brief } = service(source);

    await expect(
      brief.read({ ...viewer, principal: { ...principal, ...change } }, query),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('takes one source for each section', () => {
    const sections = new BriefSections();
    sections.register(nothing);

    expect(() => {
      sections.register(nothing);
    }).toThrow(/already registered/);
  });
});
