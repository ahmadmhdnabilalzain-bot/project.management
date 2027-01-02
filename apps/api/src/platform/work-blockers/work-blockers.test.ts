import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { WorkBlockers, type WorkViewer } from './work-blockers.js';

// Only handed on, never used: nothing of a transaction is needed.
const tx = {} as unknown as TenantTransaction;
const viewer = { projectId: 'project' } as WorkViewer;
const blocker = { id: '1', ref: 'BLK-1', wbsNodeId: 'node', titleEn: 'No access', titleAr: null };

describe('the blockers on work', () => {
  it('are_none_on_an_installation_without_the_register', async () => {
    expect(await new WorkBlockers().openOn(tx, viewer, ['node'])).toEqual([]);
  });

  it('come_from_the_register_asked_as_the_same_viewer', async () => {
    const source = vi.fn(() => Promise.resolve([blocker]));
    const blockers = new WorkBlockers();
    blockers.register(source);

    expect(await blockers.openOn(tx, viewer, ['node'])).toEqual([blocker]);
    expect(source).toHaveBeenCalledWith(tx, viewer, ['node']);
  });

  it('refuse_a_second_register', () => {
    const blockers = new WorkBlockers();
    blockers.register(() => Promise.resolve([]));

    expect(() => {
      blockers.register(() => Promise.resolve([]));
    }).toThrow('Two sources');
  });
});
