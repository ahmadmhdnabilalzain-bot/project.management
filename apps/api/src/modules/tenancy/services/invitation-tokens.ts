import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

/** What `issue` returns: the token to hand to the invitee once, and the hash that is stored. */
export interface IssuedInvitationToken {
  readonly token: string;
  readonly tokenHash: string;
}

const SECRET_BYTES = 32;
const TOKEN_SEPARATOR = '.';

/**
 * Invitation tokens are `<tenantId>.<secret>`. The tenant id routes the
 * redeemer's transaction (row-level security needs it before any row is
 * readable) and carries no authority; the secret is 32 random bytes and only
 * its SHA-256 is stored. Injected so tests can control the randomness.
 */
@Injectable()
export class InvitationTokens {
  issue(tenantId: string): IssuedInvitationToken {
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    return { token: `${tenantId}${TOKEN_SEPARATOR}${secret}`, tokenHash: hashSecret(secret) };
  }

  /** Splits a token (already shape-checked by the contract schema) into its tenant and the hash of its secret. */
  parse(token: string): { readonly tenantId: string; readonly tokenHash: string } {
    const cut = token.indexOf(TOKEN_SEPARATOR);
    return {
      tenantId: token.slice(0, cut).toLowerCase(),
      tokenHash: hashSecret(token.slice(cut + 1)),
    };
  }
}

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}
