import type { ProgressOverview } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AskContext } from '../../platform/assistant-tools/tool.js';
import { progressOverviewTool } from './progress.assistant-tool.js';

const PROJECT = '0190c7a1-0000-7000-8000-0000000000f1';
const NOTHING = {
  certifiedBp: null,
  claimedBp: null,
  plannedBp: null,
  svPoints: null,
  adherenceBp: null,
  band: null,
};

const OVERVIEW: ProgressOverview = {
  asOf: '2027-01-01',
  ...NOTHING,
  certifiedBp: 1250,
  claimedBp: 1400,
  plannedBp: 1500,
  band: 'at_risk',
  weightSetVersion: 1,
  baselineVersion: 1,
  packages: [
    {
      wbsNodeId: '0190c7a1-0000-7000-8000-00000000000a',
      code: 'STR',
      name: 'Structure',
      nameAr: 'الهيكل',
      ...NOTHING,
      plannedBp: 5,
    },
    {
      wbsNodeId: '0190c7a1-0000-7000-8000-00000000000b',
      code: 'MEP',
      name: 'Services',
      nameAr: null,
      ...NOTHING,
    },
  ],
};

const read = () =>
  progressOverviewTool({ overview: vi.fn().mockResolvedValue(OVERVIEW) }).read(
    { projectId: PROJECT } as AskContext,
    {},
  );

describe('progress_overview', () => {
  it('gives the whole project and each package the figures the screen shows', async () => {
    const { records } = await read();

    expect(records[0]).toMatchObject({
      recordId: PROJECT,
      status: 'at_risk',
      dataClass: 'S1',
      facts: [
        { label: { en: 'As of' }, value: '2027-01-01' },
        { label: { en: 'Certified' }, value: '12.5%' },
        { label: { en: 'Planned' }, value: '15.0%' },
        { label: { en: 'Claimed by the contractor' }, value: '14.0%' },
      ],
    });
    expect(records[1]).toMatchObject({ ref: 'STR', title: 'Structure' });
  });

  it('leaves out a figure that is not available, never saying zero', async () => {
    const { records } = await read();

    expect(records.map((record) => record.ref)).not.toContain('MEP');
    expect(records[1]?.facts?.map((one) => one.label.en)).toEqual(['As of', 'Planned']);
  });
});
