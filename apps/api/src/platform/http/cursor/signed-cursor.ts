import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { RequestValidationError } from '../../errors/request-validation.error.js';
import type { Clock } from '../../events/clock.js';

/** One list's cursor: which list, in which order, and what a position in it looks like. */
export interface CursorList<Position> {
  readonly name: string;
  /** The sort keys, so that a change of order refuses the cursors of the old one. */
  readonly sort: string;
  readonly position: z.ZodType<Position>;
}

/** What a cursor is bound to besides its list: the tenant and every filter of the request. */
export interface CursorScope {
  readonly tenantId: string;
  readonly filters: Readonly<Record<string, string | undefined>>;
}

/** Why a cursor was refused. For the log only: the client gets one answer for all of them. */
export type CursorRejection =
  'malformed' | 'signature' | 'version' | 'list' | 'tenant' | 'filters' | 'expired' | 'position';

export const CURSOR_LIFETIME_SECONDS = 24 * 60 * 60;

const VERSION = 1;

const envelope = z.strictObject({
  v: z.literal(VERSION),
  /** The id of the signing key. */
  i: z.string(),
  l: z.string(),
  s: z.string(),
  t: z.string(),
  f: z.string(),
  /** Expiry, in seconds since the epoch. */
  e: z.number().int(),
  k: z.unknown(),
});

/** The pagination cursor of API conventions §2.2: opaque, signed and bound to its list. */
export class CursorSigner {
  private readonly keyId: string;

  constructor(
    private readonly key: Buffer,
    private readonly clock: Clock,
    private readonly onReject: (list: string, reason: CursorRejection) => void = () => undefined,
  ) {
    this.keyId = this.sign('key-id').slice(0, 8);
  }

  encode<Position>(list: CursorList<Position>, scope: CursorScope, position: Position): string {
    const body = Buffer.from(
      JSON.stringify({
        v: VERSION,
        i: this.keyId,
        l: list.name,
        s: list.sort,
        t: scope.tenantId,
        f: hashFilters(scope.filters),
        e: this.nowSeconds() + CURSOR_LIFETIME_SECONDS,
        k: position,
      }),
    ).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  /** The position the cursor holds. A cursor this list did not issue for this request is a 400. */
  decode<Position>(list: CursorList<Position>, scope: CursorScope, cursor: string): Position {
    const [body, signature, ...rest] = cursor.split('.');
    if (body === undefined || signature === undefined || rest.length > 0) {
      return this.refuse(list, 'malformed');
    }
    if (!sameText(signature, this.sign(body))) return this.refuse(list, 'signature');
    // Signed by us, so it parses; an older format of ours still has to be refused, not trusted.
    const parsed = envelope.safeParse(
      JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown,
    );
    if (!parsed.success || parsed.data.i !== this.keyId) return this.refuse(list, 'version');
    const { l, s, t, f, e, k } = parsed.data;
    if (l !== list.name || s !== list.sort) return this.refuse(list, 'list');
    if (t !== scope.tenantId) return this.refuse(list, 'tenant');
    if (f !== hashFilters(scope.filters)) return this.refuse(list, 'filters');
    if (e <= this.nowSeconds()) return this.refuse(list, 'expired');
    const position = list.position.safeParse(k);
    return position.success ? position.data : this.refuse(list, 'position');
  }

  private sign(text: string): string {
    return createHmac('sha256', this.key).update(text, 'utf8').digest('base64url');
  }

  private nowSeconds(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }

  private refuse(list: { readonly name: string }, reason: CursorRejection): never {
    this.onReject(list.name, reason);
    throw new RequestValidationError([{ path: 'cursor', message: 'CURSOR_INVALID' }]);
  }
}

/** Filter order does not matter; an absent filter differs from every value, the empty one included. */
function hashFilters(filters: CursorScope['filters']): string {
  const present = Object.entries(filters)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(present)).digest('base64url');
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
