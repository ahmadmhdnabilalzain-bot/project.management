import { describe, expect, it, vi } from 'vitest';
import type { PrincipalRequest } from '../../../platform/authz/index.js';
import { StepUpRequiredError } from '../../../platform/authz/index.js';
import { SESSION_COOKIE } from '../domain/cookies.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { NotSignedInError } from './auth-errors.js';
import type { SessionAccessService } from './session-access.service.js';
import { StepUpService } from './step-up.service.js';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const LEVEL = { minAcr: 'pm-password', maxAgeSeconds: 300 } as const;

const TENANT = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const record = (changes: Partial<SessionRecord> = {}): SessionRecord => ({
  v: 1,
  identityId: '11111111-1111-4111-8111-111111111111',
  activeTenantId: TENANT,
  activeProjectId: null,
  userId: null,
  iss: 'https://idp.example.test',
  sub: 'sub-1',
  kcSid: 'kc-1',
  createdAt: NOW,
  lastSeenAt: NOW,
  absoluteExpiresAt: NOW + 1,
  authTime: NOW - 300_000,
  acr: 'pm-password',
  amr: ['pwd'],
  authEventId: 'event-signed-in',
  authEventTenantId: TENANT,
  rev: 0,
  nextRevalidateAt: NOW,
  deviceLabel: 'test',
  ipHash: 'ip',
  refreshTokenEnc: { kid: '22222222-2222-4222-8222-222222222222', iv: 'i', tag: 't', ct: 'c' },
  ...changes,
});

function setup(changes: Partial<SessionRecord> = {}) {
  const session = { hash: 'a'.repeat(64), record: record(changes) };
  const requireActive = vi.fn().mockResolvedValue(session);
  const audit = vi.fn().mockResolvedValue(undefined);
  const service = new StepUpService({
    access: { requireActive } as unknown as SessionAccessService,
    audit: { record: audit } as unknown as AuthAuditService,
    ipPepper: 'a-test-pepper-of-sixteen-or-more',
    now: () => NOW,
  });
  return { service, requireActive, audit };
}

const request = (headers: Record<string, string> = { cookie: `${SESSION_COOKIE}=sid-1` }) =>
  ({ headers, ip: '192.0.2.1', id: 'req-write' }) as unknown as PrincipalRequest;

describe('StepUpService', () => {
  it('returns what the session knows, from the oldest age still allowed', async () => {
    const { service, requireActive } = setup();

    await expect(service.require(request(), LEVEL)).resolves.toEqual({
      authTime: new Date(NOW - 300_000),
      acr: 'pm-password',
      amr: ['pwd'],
      issuerClass: 'platform',
      sidHash: 'a'.repeat(64),
      eventId: 'event-signed-in',
      identity: { issuer: 'https://idp.example.test', subject: 'sub-1' },
    });
    expect(requireActive).toHaveBeenCalledWith('sid-1', expect.anything());
  });

  it.each<[string, Partial<SessionRecord>, 'pm-password' | 'pm-mfa']>([
    ['the sign-in is too old', { authTime: NOW - 300_001 }, 'pm-password'],
    ['the level is too low', {}, 'pm-mfa'],
    ['the realm names no level', { acr: '1' }, 'pm-password'],
    ['the session predates step-up', { authEventId: undefined }, 'pm-password'],
    ['its event is in no audit chain', { authEventTenantId: undefined }, 'pm-password'],
    ['its event is in the chain of another tenant', { authEventTenantId: OTHER }, 'pm-password'],
    ['no tenant is acted for', { activeTenantId: null }, 'pm-password'],
  ])('asks for a step-up when %s', async (_label, changes, minAcr) => {
    const { service, audit } = setup(changes);

    const refused = service.require(request(), { minAcr, maxAgeSeconds: 300 });

    await expect(refused).rejects.toBeInstanceOf(StepUpRequiredError);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'auth.stepup.requested',
        requestId: 'req-write',
        detail: { minAcr, maxAge: 300 },
      }),
    );
  });

  it('accepts a level above the one asked', async () => {
    const { service } = setup({ acr: 'pm-mfa' });

    await expect(service.require(request(), LEVEL)).resolves.toMatchObject({ acr: 'pm-mfa' });
  });

  it('gives an empty method list when the provider sent none', async () => {
    const { service } = setup({ amr: undefined });

    await expect(service.require(request(), LEVEL)).resolves.toMatchObject({ amr: [] });
  });

  it.each<[string, Record<string, string>]>([
    ['no session cookie', {}],
    [
      'a bearer token beside the cookie',
      { authorization: 'Bearer x', cookie: `${SESSION_COOKIE}=sid-1` },
    ],
  ])('refuses a request with %s', async (_label, headers) => {
    const { service, requireActive } = setup();

    await expect(service.require(request(headers), LEVEL)).rejects.toBeInstanceOf(NotSignedInError);
    expect(requireActive).not.toHaveBeenCalled();
  });
});
