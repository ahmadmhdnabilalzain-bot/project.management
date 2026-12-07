import { describe, expect, it } from 'vitest';
import { ATTACHMENT_STATUSES } from '../../platform/database/schema/index.js';
import {
  assertTransition,
  canTransition,
  IllegalAttachmentTransitionError,
  isDownloadable,
  needsScan,
} from './attachment-status.js';

describe('attachment state machine', () => {
  it.each([
    ['pending_upload', 'quarantined'],
    ['pending_upload', 'rejected'],
    ['pending_upload', 'deleted'],
    ['quarantined', 'clean'],
    ['quarantined', 'infected'],
    ['quarantined', 'scan_failed'],
    ['quarantined', 'rejected'],
    ['quarantined', 'deleted'],
    ['scan_failed', 'quarantined'],
    ['scan_failed', 'deleted'],
    ['clean', 'deleted'],
    ['infected', 'deleted'],
    ['rejected', 'deleted'],
  ] as const)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each([
    ['pending_upload', 'clean'],
    ['pending_upload', 'infected'],
    ['scan_failed', 'clean'],
    ['scan_failed', 'infected'],
    ['infected', 'clean'],
    ['infected', 'quarantined'],
    ['clean', 'infected'],
    ['clean', 'quarantined'],
    ['clean', 'rejected'],
    ['rejected', 'clean'],
    ['quarantined', 'pending_upload'],
    ['deleted', 'clean'],
    ['deleted', 'deleted'],
  ] as const)('forbids %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => {
      assertTransition(from, to);
    }).toThrow(IllegalAttachmentTransitionError);
  });

  it('never lets a status move to itself', () => {
    for (const status of ATTACHMENT_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it('makes only clean files downloadable', () => {
    expect(ATTACHMENT_STATUSES.filter(isDownloadable)).toEqual(['clean']);
  });

  it('scans exactly the confirmed uploads still waiting for a verdict', () => {
    expect(ATTACHMENT_STATUSES.filter(needsScan)).toEqual(['quarantined', 'scan_failed']);
  });
});
