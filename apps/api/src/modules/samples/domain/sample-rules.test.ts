import { describe, expect, it } from 'vitest';
import { mayAnswerFor, missingForSample, type SampleReadiness } from './sample-rules.js';

const ready: SampleReadiness = {
  sampleKind: 'physical_sample',
  photosPriceFreeConfirmed: true,
  appliesProjectWide: false,
  usageLocationCount: 1,
  fileRoles: ['sample_submitted', 'datasheet'],
};

describe('missingForSample', () => {
  it('asks for nothing when the sample is complete', () => {
    expect(missingForSample(ready)).toEqual([]);
  });

  it('names everything that is missing', () => {
    const bare = {
      ...ready,
      photosPriceFreeConfirmed: false,
      usageLocationCount: 0,
      fileRoles: ['sample_submitted'],
    };
    expect(missingForSample(bare)).toEqual([
      'files.datasheet',
      'photosPriceFreeConfirmed',
      'usageLocationNodeIds',
    ]);
  });

  it.each(['mock_up', 'finish_board'] as const)('asks a %s for no datasheet', (sampleKind) => {
    expect(missingForSample({ ...ready, sampleKind, fileRoles: ['sample_submitted'] })).toEqual([]);
  });

  it('accepts project wide use without a location', () => {
    const wide = { ...ready, appliesProjectWide: true, usageLocationCount: 0 };
    expect(missingForSample(wide)).toEqual([]);
  });
});

describe('mayAnswerFor', () => {
  it.each([
    ['the sender itself', 'a', false, true],
    ['a company on record only', 'b', true, true],
    ['another company that sends for itself', 'b', false, false],
  ])('%s', (_name, organisationId, recordOnly, allowed) => {
    expect(mayAnswerFor('a', { organisationId, recordOnly })).toBe(allowed);
  });
});
