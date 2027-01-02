import { describe, expect, it } from 'vitest';
import { scopeOfKey } from '../attachments/attachment.storage.js';
import { exportKeyFor } from './export-key.js';

const job = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  projectId: '22222222-2222-4222-8222-222222222222',
  id: '33333333-3333-4333-8333-333333333333',
};

describe('export key', () => {
  it('lies where the document jobs may write', () => {
    expect(exportKeyFor(job)).toBe(`t/${job.tenantId}/${job.projectId}/stored/export-${job.id}`);
  });

  it('is not taken for an upload, so the orphan cleanup leaves the file alone', () => {
    expect(scopeOfKey(exportKeyFor(job))).toBeUndefined();
  });
});
