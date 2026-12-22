import { describe, expect, it } from 'vitest';
import { type SignableRecord, UNWIRED_STEP_UP } from '../ports.js';
import { type Challenge, checkCommit, type CommitFacts, subjectDigest } from './commit-checks.js';

const drawing = {
  documentVersionId: '33333333-3333-4333-8333-333333333333',
  sha256: 'a'.repeat(64),
  role: 'drawing',
};
const record: SignableRecord = {
  recordType: 'submittal_revision',
  recordId: '11111111-1111-4111-8111-111111111111',
  ref: 'SUB-0012',
  projectId: '22222222-2222-4222-8222-222222222222',
  rowVersion: 4,
  snapshot: Uint8Array.from([1, 2, 3]),
  snapshotSchemaVersion: 1,
  attachments: [drawing],
  fullyVisible: true,
  context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
  intents: ['approve_record'],
};
const person = { userId: 'u-1', organisationId: 'o-1', sidHash: 's-1' };
const now = new Date('2026-12-22T10:00:00.000Z');
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
const challenge: Challenge = {
  ...person,
  subjectSha256: subjectDigest(record, 'approve_record'),
  intentCode: 'approve_record',
  expiresAt: new Date(now.getTime() + 1000),
  consumedAt: null,
};
const facts: CommitFacts = {
  challenge,
  signer: person,
  record,
  authentication: { authTime: ago(60), acr: 'pm-password', amr: ['pwd'], eventId: null },
  minimumAcr: 'pm-password',
  now,
};
const check = (change: Partial<CommitFacts>) => checkCommit({ ...facts, ...change });
const changed = (change: Partial<SignableRecord>) => check({ record: { ...record, ...change } });

describe('committing a signature', () => {
  it('passes for the person, company and record the challenge was made for', () => {
    expect(check({})).toBeNull();
  });

  it.each([
    ['another person', { userId: 'u-2' }],
    ['another company', { organisationId: 'o-2' }],
    ['another session', { sidHash: 's-2' }],
  ])('refuses %s as if there were no challenge', (_name, change) => {
    expect(check({ signer: { ...person, ...change } })).toBe('NOT_FOUND');
  });

  it.each([
    ['a new row version', { rowVersion: 5 }],
    ['other signed fields', { snapshot: Uint8Array.from([1, 2, 4]) }],
    ['another file', { attachments: [{ ...drawing, sha256: 'b'.repeat(64) }] }],
    ['no file', { attachments: [] }],
    ['another step', { context: { ...record.context, outcome: 'approved' } }],
    ['another record', { recordId: '44444444-4444-4444-8444-444444444444' }],
    ['another kind of record', { recordType: 'drawing' }],
    ['a file in another role', { attachments: [{ ...drawing, role: 'calculation' }] }],
    [
      'the same bytes as another file version',
      {
        attachments: [{ ...drawing, documentVersionId: '77777777-7777-4777-8777-777777777777' }],
      },
    ],
    ['an act no longer open', { intents: [] }],
  ])('refuses a record that changed since the challenge: %s', (_name, change) => {
    expect(changed(change)).toBe('STALE_VERSION');
  });

  it('refuses a record the company no longer sees, or sees only in part', () => {
    expect(check({ record: undefined })).toBe('NOT_FOUND');
    expect(changed({ fullyVisible: false })).toBe('SIGNATURE_SUBJECT_NOT_VISIBLE');
  });

  it('uses a challenge once, and not after it expires', () => {
    expect(check({ challenge: { ...challenge, consumedAt: ago(1) } })).toBe(
      'SIGNATURE_CHALLENGE_USED',
    );
    expect(check({ challenge: { ...challenge, expiresAt: now } })).toBe(
      'SIGNATURE_CHALLENGE_EXPIRED',
    );
  });

  it('accepts no one while the sign-in module has not provided step-up', async () => {
    for (const session of ['s-1', '', 'a session that just signed in']) {
      const authentication = await UNWIRED_STEP_UP.authenticationOf(session);
      expect(check({ authentication })).toBe('STEP_UP_REQUIRED');
    }
  });

  it('asks for a new authentication after five minutes, or for a stronger one', () => {
    const authentication = { authTime: ago(300), acr: 'pm-password', amr: [], eventId: null };
    expect(check({ authentication })).toBeNull();
    expect(check({ authentication: { ...authentication, authTime: ago(301) } })).toBe(
      'STEP_UP_REQUIRED',
    );
    expect(check({ authentication: null })).toBe('STEP_UP_REQUIRED');
    expect(check({ minimumAcr: 'pm-mfa' })).toBe('STEP_UP_REQUIRED');
    expect(check({ authentication: { ...authentication, acr: 'tenant-gold' } })).toBe(
      'STEP_UP_REQUIRED',
    );
  });

  it('allows a sign-in clock at most a minute ahead of the database', () => {
    const signedInAt = (secondsAhead: number) =>
      check({
        authentication: {
          authTime: ago(-secondsAhead),
          acr: 'pm-password',
          amr: [],
          eventId: null,
        },
      });
    expect(signedInAt(60)).toBeNull();
    expect(signedInAt(61)).toBe('STEP_UP_REQUIRED');
  });

  it.each([
    ['its reference', { ref: 'SUB-0013' }],
    ['its project', { projectId: '66666666-6666-4666-8666-666666666666' }],
    ['its schema', { snapshotSchemaVersion: 2 }],
  ])('counts %s as part of what the signer was shown', (_name, change) => {
    expect(changed(change)).toBe('STALE_VERSION');
  });

  it('gives the same digest however the files are listed', () => {
    const second = {
      documentVersionId: '55555555-5555-4555-8555-555555555555',
      sha256: 'c'.repeat(64),
      role: 'calc',
    };
    expect(subjectDigest({ ...record, attachments: [drawing, second] }, 'approve_record')).toBe(
      subjectDigest({ ...record, attachments: [second, drawing] }, 'approve_record'),
    );
    expect(subjectDigest(record, 'reject_record')).not.toBe(challenge.subjectSha256);
  });
});
