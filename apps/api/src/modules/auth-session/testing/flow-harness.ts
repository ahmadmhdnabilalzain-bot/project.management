import { endProviderSession } from '../services/provider-logout.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type {
  InvitationAcceptance,
  InvitationPreview,
  InvitationRef,
  InvitationRefusalReason,
} from '../../../platform/auth/invitation.js';
import type { VerifiedSignIn } from '../../../platform/auth/verified-sign-in.js';
import type { AuthConfig } from '../../../config/index.js';
import type { Database } from '../../../platform/database/database.js';
import { InMemorySessionStore } from '../adapters/in-memory-session-store.js';
import { KeycloakOidcClient } from '../adapters/keycloak-oidc-client.js';
import { LocalKeyProvider } from '../adapters/local-key-provider.js';
import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import type {
  SessionKeyRepository,
  SessionKeyRow,
} from '../repositories/session-key.repository.js';
import { AuthAuditService } from '../services/auth-audit.service.js';
import { AuthFlowService } from '../services/auth-flow.service.js';
import { DataKeyService } from '../services/data-key.service.js';
import { SessionService } from '../services/session.service.js';
import { FakeIdp } from './fake-idp.js';

export const ISSUER = 'https://idp.example.test/realms/pm';
export const CLIENT_ID = 'pm-web';

/** In-memory stand-in for the identity tables: who is linked to which tenants. */
export class FakeIdentities {
  readonly identityBySubject = new Map<string, string>();
  readonly tenantsByIdentity = new Map<string, string[]>();
  readonly userByIdentityTenant = new Map<string, string>();

  link(subject: string, tenantIds: string[]): string {
    const identity = randomUUID();
    this.identityBySubject.set(`${ISSUER}|${subject}`, identity);
    this.tenantsByIdentity.set(identity, tenantIds);
    for (const tenant of tenantIds) {
      this.userByIdentityTenant.set(`${identity}|${tenant}`, randomUUID());
    }
    return identity;
  }

  findIdentityId(issuer: string, subject: string): Promise<string | null> {
    return Promise.resolve(this.identityBySubject.get(`${issuer}|${subject}`) ?? null);
  }
  tenantsFor(identity: string): Promise<string[]> {
    return Promise.resolve(this.tenantsByIdentity.get(identity) ?? []);
  }
  findUserIdInTenant(_tx: unknown, identity: string): Promise<string | null> {
    for (const [key, user] of this.userByIdentityTenant) {
      if (key.startsWith(`${identity}|`)) {
        return Promise.resolve(user);
      }
    }
    return Promise.resolve(null);
  }
}

/** Stand-in for the tenancy side of invitations: it links the identity, or refuses. */
export class FakeInvitations implements InvitationAcceptance {
  readonly accepted: { signIn: VerifiedSignIn; invitation: InvitationRef }[] = [];
  /** Set to make every acceptance refused, with this reason. */
  refusal: InvitationRefusalReason | null = null;
  /** Set to make the preview of every token fail with this. */
  previewFailure: Error | null = null;
  /** Refusals the sign-in flow decided on itself. */
  readonly refusedSignIns: InvitationRefusalReason[] = [];
  /** Tenants the person already belongs to besides the inviting one. */
  alsoBelongsTo: string[] = [];

  constructor(private readonly identities: FakeIdentities) {}

  invitationRef(token: string): InvitationRef {
    const [tenantId = '', secret = ''] = token.split('.');
    return { tenantId, tokenHash: createHash('sha256').update(secret).digest('hex') };
  }

  refuseSignIn(_invitation: InvitationRef, reason: InvitationRefusalReason) {
    this.refusedSignIns.push(reason);
    return Promise.resolve(Object.assign(new Error('refused'), { refusalReason: reason }));
  }

  previewInvitation(): Promise<InvitationPreview> {
    if (this.previewFailure !== null) return Promise.reject(this.previewFailure);
    return Promise.resolve({ tenantName: 'Tenant', organisationName: 'Organisation' });
  }

  acceptInvitation(signIn: VerifiedSignIn, invitation: InvitationRef): Promise<void> {
    if (this.refusal !== null) {
      return Promise.reject(Object.assign(new Error('refused'), { refusalReason: this.refusal }));
    }
    this.accepted.push({ signIn, invitation });
    this.identities.link(signIn.subject, [invitation.tenantId, ...this.alsoBelongsTo]);
    return Promise.resolve();
  }
}

class MemoryKeyRepository {
  rows: SessionKeyRow[] = [];
  findActive(): Promise<SessionKeyRow | undefined> {
    return Promise.resolve(this.rows[0]);
  }
  findByKid(kid: string): Promise<SessionKeyRow | undefined> {
    return Promise.resolve(this.rows.find((r) => r.kid === kid));
  }
  insertActive(
    kid: string,
    wrappedDek: Buffer,
    provider: string,
  ): Promise<SessionKeyRow | undefined> {
    const row = { kid, wrappedDek, provider };
    this.rows.push(row);
    return Promise.resolve(row);
  }
}

export function testAuthConfig(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    publicOrigin: 'https://app.example.test',
    oidc: { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: 'test-only-value' },
    sessionValkeyUrl: 'redis://unused',
    keyProvider: 'local',
    localKeyEncryptionKey: randomBytes(32),
    ipPepper: 'a-test-pepper-of-sixteen-or-more',
    idleSeconds: 1800,
    absoluteSeconds: 43_200,
    maxSessionsPerIdentity: 5,
    stepUpMaxAgeSeconds: 300,
    clockLeewaySeconds: 30,
    mobileClientId: null,
    maxPendingLoginTransactions: 10_000,
    ...overrides,
  };
}

/** The whole flow wired against in-memory fakes, for unit and HTTP tests (no Docker, no live IdP). */
export function buildFlowHarness(configOverrides: Partial<AuthConfig> = {}) {
  const clock = { nowMs: Date.UTC(2026, 11, 7, 12, 0, 0) };
  const now = () => clock.nowMs;
  const config = testAuthConfig(configOverrides);
  const store = new InMemorySessionStore(now);
  const idp = new FakeIdp({ issuer: ISSUER, clientId: CLIENT_ID, now });
  const oidc = new KeycloakOidcClient(
    {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      clientSecret: config.oidc.clientSecret,
      clockLeewaySeconds: 30,
    },
    { fetch: idp.fetch, now },
  );
  const keyRepository = new MemoryKeyRepository();
  const dataKeys = new DataKeyService(
    keyRepository as unknown as SessionKeyRepository,
    new LocalKeyProvider(config.localKeyEncryptionKey ?? randomBytes(32)),
  );
  const logs: { level: string; fields: Record<string, unknown>; message: string }[] = [];
  const log = {
    warn: (fields: Record<string, unknown>, message: string) =>
      logs.push({ level: 'warn', fields, message }),
    error: (fields: Record<string, unknown>, message: string) =>
      logs.push({ level: 'error', fields, message }),
  };
  const sessions = new SessionService(
    store,
    {
      idleSeconds: config.idleSeconds,
      absoluteSeconds: config.absoluteSeconds,
      maxSessionsPerIdentity: config.maxSessionsPerIdentity,
    },
    now,
    async (hash, record) => {
      await endProviderSession({ dataKeys, oidc, log }, hash, record);
    },
  );
  const identities = new FakeIdentities();
  const events: AuthAuditEvent[] = [];
  // The tenant chain, kept in memory; a test can make it fail or hook the moment of the append.
  const chained: { tenantId: string; event: AuthAuditEvent }[] = [];
  const chain = {
    record: (tenantId: string, event: AuthAuditEvent): Promise<void> => {
      chained.push({ tenantId, event });
      return Promise.resolve();
    },
  };
  const audit = new AuthAuditService({ record: (e) => events.push(e) }, store, now, chain);
  const database = {
    withTenant: <T>(_tenant: string, fn: (tx: unknown) => Promise<T>) => fn({}),
  } as unknown as Database;
  const invitations = new FakeInvitations(identities);
  const flow = new AuthFlowService({
    invitations,
    store,
    sessions,
    oidc,
    dataKeys,
    identities: identities as unknown as IdentityRepository,
    database,
    audit,
    config,
    log,
    now,
  });
  return {
    clock,
    now,
    config,
    store,
    idp,
    oidc,
    sessions,
    dataKeys,
    identities,
    invitations,
    events,
    chain,
    chained,
    logs,
    audit,
    flow,
  };
}
export type FlowHarness = ReturnType<typeof buildFlowHarness>;

const harnessCaller = { ipHash: 'iphash-1', requestId: 'req-1' };

/** The browser's side of a whole sign-in; returns the new session's id. */
export async function signIn(
  h: FlowHarness,
  subject: string,
  tenants: string[],
): Promise<{ sessionId: string }> {
  if (!h.identities.identityBySubject.has(`${ISSUER}|${subject}`)) {
    h.identities.link(subject, tenants);
  }
  const start = await h.flow.start(
    { returnTo: undefined, transactionCookieCount: 0 },
    harnessCaller,
  );
  const url = new URL(start.redirectUrl);
  const code = h.idp.issueCode({
    sub: subject,
    nonce: url.searchParams.get('nonce') ?? '',
    challenge: url.searchParams.get('code_challenge') ?? '',
  });
  const result = await h.flow.callback(
    {
      query: { code, state: url.searchParams.get('state') ?? '' },
      cookies: new Map([[start.txCookie.name, start.txCookie.value]]),
      oldSessionId: undefined,
      userAgentLabel: 'Chrome on Linux',
    },
    harnessCaller,
  );
  if (!result.ok) throw new Error(`sign-in failed: ${result.code}`);
  return { sessionId: result.sessionId };
}
