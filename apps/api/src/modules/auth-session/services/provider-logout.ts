import { sidHashPrefix } from '../domain/ids.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { IdpLogoutResult, OidcClient } from '../ports/oidc-client.port.js';
import type { DataKeyService } from './data-key.service.js';
import { decryptRefreshToken } from './refresh-token-crypto.js';

export interface ProviderLogoutDeps {
  readonly dataKeys: DataKeyService;
  readonly oidc: OidcClient;
  readonly log: { error(fields: Record<string, unknown>, message: string): void };
}

/**
 * Ends the identity provider's session behind a stored session, server to server. It never throws:
 * our own session ends whatever happens, and a failure is logged with the session prefix.
 * `unreadable` means the stored refresh token could not be decrypted.
 */
export async function endProviderSession(
  deps: ProviderLogoutDeps,
  hash: string,
  record: SessionRecord,
): Promise<IdpLogoutResult | 'unreadable'> {
  const sid = sidHashPrefix(hash);
  try {
    const key = await deps.dataKeys.keyFor(record.refreshTokenEnc.kid);
    if (key === undefined) {
      throw new Error('data key missing');
    }
    const outcome = await deps.oidc.endIdpSession(
      decryptRefreshToken(record.refreshTokenEnc, key, hash),
    );
    if (outcome === 'failed') {
      deps.log.error({ sid }, 'Identity provider logout failed; local session destroyed');
    }
    return outcome;
  } catch (error) {
    deps.log.error({ err: error, sid }, 'Could not read the refresh token for provider logout');
    return 'unreadable';
  }
}
