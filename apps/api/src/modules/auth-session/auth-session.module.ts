import { createRefreshRecorder } from './services/refresh-metric.js';
import { endProviderSession } from './services/provider-logout.js';
import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { AuthConfig } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { PRINCIPAL_SOURCE, STEP_UP_CHECK } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { AccountController } from './account.controller.js';
import { MobileController } from './mobile.controller.js';
import { MobileAccountService } from './services/mobile-account.service.js';
import { BackchannelLogoutController } from './backchannel-logout.controller.js';
import { AuthController } from './auth.controller.js';
import { AuthRequestChecks } from './auth-request-checks.js';
import { AUTH_CONFIG, INVITATION_ACCEPTANCE } from './auth-session.tokens.js';
import { InvitationController } from './invitation.controller.js';
import type { InvitationAcceptance } from '../../platform/auth/invitation.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { UserService } from '../tenancy/services/user.service.js';
import { KeycloakOidcClient } from './adapters/keycloak-oidc-client.js';
import { KEY_STORE, type KeyStore } from '../../platform/crypto/key-store/key-store.js';
import { createSessionKeyProvider } from './adapters/session-key-provider.factory.js';
import { SecurityLogAuditSink } from './adapters/security-log-audit-sink.js';
import { DatabaseTenantAuditChain } from './adapters/tenant-audit-chain.js';
import { ValkeySessionStore } from './adapters/valkey-session-store.js';
import { AUTH_AUDIT_SINK, type AuthAuditSink } from './ports/auth-audit.port.js';
import {
  type AccessTokenVerifier,
  OIDC_CLIENT,
  type OidcClient,
} from './ports/oidc-client.port.js';
import {
  SESSION_KEY_PROVIDER,
  type SessionKeyProvider,
} from './ports/session-key-provider.port.js';
import { WINDOW_COUNTER } from '../../platform/search/index.js';
import { SESSION_STORE, type SessionStore } from './ports/session-store.port.js';
import { ParticipationRepository } from './repositories/participation.repository.js';
import { IdentityRepository } from './repositories/identity.repository.js';
import { SessionKeyRepository } from './repositories/session-key.repository.js';
import { BackchannelLogoutService } from './services/backchannel-logout.service.js';
import { AuthAuditService } from './services/auth-audit.service.js';
import { AuthFlowService } from './services/auth-flow.service.js';
import { DataKeyService } from './services/data-key.service.js';
import { RateLimiter } from './services/rate-limiter.js';
import { RemovedUserSessions } from './services/removed-user-sessions.js';
import { SessionAccessService } from './services/session-access.service.js';
import { StepUpService } from './services/step-up.service.js';
import { BearerCallers } from './services/bearer-caller.js';
import { SessionPrincipalSource } from './services/session-principal-source.js';
import { SessionProjectService } from './services/session-project.service.js';
import { SessionRevalidationService } from './services/session-revalidation.service.js';
import { SessionService } from './services/session.service.js';

/**
 * The browser-session module (ADR-0011): sign-in as a confidential OIDC client, a
 * server-side session behind an opaque cookie, logout and the device list. Registered
 * only when the auth settings are configured (`config.auth !== null`), so existing
 * deployments and tests that do not use it are unchanged.
 *
 * It also tells the policy guard who calls a business route (slice 2a-1). Token refresh, tenant
 * switching, step-up and the web swap are later slices.
 */
@Module({})
export class AuthSessionModule implements OnApplicationShutdown {
  constructor(@Inject(SESSION_STORE) private readonly store: SessionStore) {}

  static register(auth: AuthConfig): DynamicModule {
    return {
      module: AuthSessionModule,
      // `PolicyGuard` lives in `AuthzModule` and asks this module who is calling.
      global: true,
      exports: [PRINCIPAL_SOURCE, STEP_UP_CHECK, WINDOW_COUNTER],
      imports: [TenancyModule],
      controllers: [
        AuthController,
        AccountController,
        MobileController,
        BackchannelLogoutController,
        InvitationController,
      ],
      providers: [
        { provide: INVITATION_ACCEPTANCE, useExisting: UserService },
        { provide: AUTH_CONFIG, useValue: auth },
        { provide: WINDOW_COUNTER, useExisting: SESSION_STORE },
        {
          provide: SESSION_STORE,
          inject: [PinoLogger],
          useFactory: async (logger: PinoLogger): Promise<SessionStore> => {
            logger.setContext('SessionStore');
            const store = ValkeySessionStore.connect(auth.sessionValkeyUrl, (error) => {
              logger.error({ err: error }, 'Session store connection error');
            });
            try {
              await store.assertNoEviction((reason) => {
                logger.warn(
                  { reason },
                  'Cannot verify that the session Valkey uses maxmemory-policy noeviction. If it evicts keys, sessions are silently lost under memory pressure. Confirm the policy in the provider console.',
                );
              });
            } catch (error) {
              await store.quit().catch(() => undefined);
              throw error;
            }
            return store;
          },
        },
        {
          provide: SESSION_KEY_PROVIDER,
          inject: [KEY_STORE],
          useFactory: (keyStore: KeyStore): SessionKeyProvider =>
            createSessionKeyProvider(auth, keyStore),
        },
        {
          provide: OIDC_CLIENT,
          useFactory: (): OidcClient & AccessTokenVerifier =>
            new KeycloakOidcClient({
              issuer: auth.oidc.issuer,
              clientId: auth.oidc.clientId,
              clientSecret: auth.oidc.clientSecret,
              clockLeewaySeconds: auth.clockLeewaySeconds,
            }),
        },
        {
          provide: AUTH_AUDIT_SINK,
          inject: [PinoLogger],
          useFactory: (logger: PinoLogger): AuthAuditSink => {
            logger.setContext('AuthAudit');
            return new SecurityLogAuditSink(logger);
          },
        },
        {
          provide: SessionKeyRepository,
          inject: [Database],
          useFactory: (db: Database) => new SessionKeyRepository(db.client),
        },
        {
          provide: IdentityRepository,
          inject: [Database],
          useFactory: (db: Database) => new IdentityRepository(db.client),
        },
        {
          provide: DataKeyService,
          inject: [SessionKeyRepository, SESSION_KEY_PROVIDER],
          useFactory: (repository: SessionKeyRepository, provider: SessionKeyProvider) =>
            new DataKeyService(repository, provider),
        },
        {
          provide: SessionService,
          inject: [SESSION_STORE, DataKeyService, OIDC_CLIENT, PinoLogger],
          useFactory: (
            store: SessionStore,
            dataKeys: DataKeyService,
            oidc: OidcClient,
            logger: PinoLogger,
          ) => {
            logger.setContext('ProviderLogout');
            return new SessionService(
              store,
              {
                idleSeconds: auth.idleSeconds,
                absoluteSeconds: auth.absoluteSeconds,
                maxSessionsPerIdentity: auth.maxSessionsPerIdentity,
              },
              () => Date.now(),
              async (hash, record) => {
                await endProviderSession({ dataKeys, oidc, log: logger }, hash, record);
              },
            );
          },
        },
        {
          provide: AuthAuditService,
          inject: [AUTH_AUDIT_SINK, SESSION_STORE, Database, AuditWriter, PinoLogger],
          useFactory: (
            sink: AuthAuditSink,
            store: SessionStore,
            database: Database,
            writer: AuditWriter,
            logger: PinoLogger,
          ) => {
            logger.setContext('AuthAuditChain');
            return new AuthAuditService(
              sink,
              store,
              () => Date.now(),
              new DatabaseTenantAuditChain(database, writer),
              (error, event) => {
                logger.error(
                  { err: error, event: event.name },
                  'Could not append an auth event to the tenant audit log',
                );
              },
            );
          },
        },
        {
          provide: RateLimiter,
          inject: [SESSION_STORE],
          useFactory: (store: SessionStore) => new RateLimiter(store),
        },
        {
          provide: RemovedUserSessions,
          inject: [SessionService, AuthAuditService],
          useFactory: (sessions: SessionService, audit: AuthAuditService) =>
            new RemovedUserSessions(sessions, audit),
        },
        {
          provide: SessionProjectService,
          inject: [Database, SessionService, RemovedUserSessions],
          useFactory: (
            database: Database,
            sessions: SessionService,
            removed: RemovedUserSessions,
          ) =>
            new SessionProjectService({
              participations: new ParticipationRepository(),
              database,
              sessions,
              removed,
            }),
        },
        AuthRequestChecks,
        {
          provide: SessionRevalidationService,
          inject: [
            SESSION_STORE,
            SessionService,
            OIDC_CLIENT,
            DataKeyService,
            AuthAuditService,
            PinoLogger,
          ],
          useFactory: (
            store: SessionStore,
            sessions: SessionService,
            oidc: OidcClient,
            dataKeys: DataKeyService,
            audit: AuthAuditService,
            logger: PinoLogger,
          ) => {
            logger.setContext('SessionRevalidation');
            return new SessionRevalidationService({
              store,
              sessions,
              oidc,
              dataKeys,
              audit,
              refreshed: createRefreshRecorder(),
              log: logger,
            });
          },
        },
        {
          provide: BackchannelLogoutService,
          inject: [SESSION_STORE, SessionService, OIDC_CLIENT, AuthAuditService, PinoLogger],
          useFactory: (
            store: SessionStore,
            sessions: SessionService,
            oidc: OidcClient,
            audit: AuthAuditService,
            logger: PinoLogger,
          ) => {
            logger.setContext('BackchannelLogout');
            return new BackchannelLogoutService({
              store,
              sessions,
              oidc,
              audit,
              issuer: auth.oidc.issuer,
              log: logger,
            });
          },
        },
        {
          provide: SessionAccessService,
          inject: [
            SessionService,
            AuthAuditService,
            SessionProjectService,
            RemovedUserSessions,
            SessionRevalidationService,
          ],
          useFactory: (
            sessions: SessionService,
            audit: AuthAuditService,
            profiles: SessionProjectService,
            removed: RemovedUserSessions,
            revalidation: SessionRevalidationService,
          ) =>
            new SessionAccessService(
              sessions,
              audit,
              auth.stepUpMaxAgeSeconds,
              auth.idleSeconds,
              profiles,
              removed,
              revalidation,
            ),
        },
        {
          provide: STEP_UP_CHECK,
          inject: [SessionAccessService, AuthAuditService],
          useFactory: (access: SessionAccessService, audit: AuthAuditService) =>
            new StepUpService({ access, audit, ipPepper: auth.ipPepper }),
        },
        {
          provide: BearerCallers,
          inject: [OIDC_CLIENT, IdentityRepository, PinoLogger],
          useFactory: (
            oidc: OidcClient & AccessTokenVerifier,
            identities: IdentityRepository,
            logger: PinoLogger,
          ): BearerCallers | null => {
            logger.setContext('BearerCallers');
            return auth.mobileClientId === null
              ? null
              : new BearerCallers({
                  verifier: oidc,
                  clientId: auth.mobileClientId,
                  identities,
                  log: logger,
                });
          },
        },
        {
          provide: MobileAccountService,
          inject: [BearerCallers, IdentityRepository, Database],
          useFactory: (
            bearer: BearerCallers | null,
            identities: IdentityRepository,
            database: Database,
          ) =>
            new MobileAccountService({
              phones:
                bearer === null || auth.mobileClientId === null
                  ? null
                  : { bearer, clientId: auth.mobileClientId },
              issuer: auth.oidc.issuer,
              identities,
              participations: new ParticipationRepository(),
              database,
            }),
        },
        {
          provide: PRINCIPAL_SOURCE,
          inject: [
            SessionAccessService,
            RemovedUserSessions,
            IdentityRepository,
            Database,
            AuthAuditService,
            AuditWriter,
            PinoLogger,
            BearerCallers,
          ],
          useFactory: (
            access: SessionAccessService,
            removed: RemovedUserSessions,
            identities: IdentityRepository,
            database: Database,
            audit: AuthAuditService,
            writer: AuditWriter,
            logger: PinoLogger,
            bearer: BearerCallers | null,
          ) => {
            logger.setContext('SessionPrincipal');
            return new SessionPrincipalSource({
              access,
              removed,
              identities,
              participations: new ParticipationRepository(),
              database,
              audit,
              chain: new DatabaseTenantAuditChain(database, writer),
              publicOrigin: auth.publicOrigin,
              ipPepper: auth.ipPepper,
              log: logger,
              bearer,
            });
          },
        },
        {
          provide: AuthFlowService,
          inject: [
            SESSION_STORE,
            SessionService,
            OIDC_CLIENT,
            DataKeyService,
            IdentityRepository,
            Database,
            AuthAuditService,
            PinoLogger,
            INVITATION_ACCEPTANCE,
          ],
          useFactory: (
            store: SessionStore,
            sessions: SessionService,
            oidc: OidcClient,
            dataKeys: DataKeyService,
            identities: IdentityRepository,
            database: Database,
            audit: AuthAuditService,
            logger: PinoLogger,
            invitations: InvitationAcceptance,
          ) => {
            logger.setContext('AuthFlow');
            return new AuthFlowService({
              store,
              sessions,
              oidc,
              dataKeys,
              identities,
              database,
              audit,
              config: auth,
              log: logger,
              invitations,
            });
          },
        },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.store instanceof ValkeySessionStore) {
      await this.store.quit();
    }
  }
}
