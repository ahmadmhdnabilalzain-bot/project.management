import { sessionHash as hashOf, sessionRefOf } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import { parseSessionRecord, type SessionRecord } from '../domain/session-record.js';
import type { SessionStore } from '../ports/session-store.port.js';

/** The idle timer is refreshed at most once a minute, so a busy page is not a write per request (ADR-0011 D5). */
const TOUCH_INTERVAL_MS = 60_000;
/** Each retry means another request wrote the same session in between. */
const WRITE_ATTEMPTS = 5;

/** The note of a session the identity provider refused; not a `RevokeReason`: nobody revoked it. */
export const PROVIDER_REFUSED = 'provider';

export interface SessionLimits {
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
  readonly maxSessionsPerIdentity: number;
}

export class SessionWriteContendedError extends Error {
  constructor() {
    super('The session was changed by other requests too often; nothing was written.');
    this.name = 'SessionWriteContendedError';
  }
}

export type RevokeReason =
  | 'cap_exceeded'
  | 'device_list'
  | 'credential_change'
  | 'user_disabled'
  | 'role_change'
  | 'admin'
  | 'backchannel'
  | 'key_missing';

export type ResolvedSession =
  | { readonly kind: 'none' }
  | { readonly kind: 'revoked'; readonly reason: string }
  /** The identity provider no longer honoured it: the same answer for every request (ADR-0011 D5). */
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'expired';
      readonly limit: 'idle' | 'absolute';
      readonly record: SessionRecord;
    }
  | { readonly kind: 'active'; readonly hash: string; readonly record: SessionRecord };

export interface DeviceEntry {
  readonly sessionRef: string;
  readonly hash: string;
  readonly record: SessionRecord;
}

/**
 * Session lifecycle in the store (ADR-0011 D2, D5, D12). It owns the record, its two
 * indexes (`kcsid`, `usess`), the lifetimes and the per-identity cap. Every method
 * propagates `SessionStoreUnavailableError`; none treats a store failure as "no session".
 */
export class SessionService {
  constructor(
    private readonly store: SessionStore,
    private readonly limits: SessionLimits,
    private readonly now: () => number = () => Date.now(),
    /** Ends the provider session of a revoked session. Must not throw. */
    private readonly endAtProvider: (hash: string, record: SessionRecord) => Promise<void> = () =>
      Promise.resolve(),
  ) {}

  /** The store expires a session at the earlier of its idle and absolute deadlines. */
  expiresAtMs(record: SessionRecord): number {
    return Math.min(record.absoluteExpiresAt, record.lastSeenAt + this.limits.idleSeconds * 1000);
  }

  /**
   * Stores a new session, indexes it, then applies the cap. The cap never selects the
   * session just written (D12). Returns the hashes it evicted, for auditing.
   */
  async create(record: SessionRecord, sessionHash: string): Promise<string[]> {
    await this.write(record, sessionHash);
    await this.indexProviderSession(record, sessionHash);
    return this.enforceCap(record, [sessionHash]);
  }

  /**
   * Stores a session that will take the place of `replaces`, which stays until `takeOver`. From
   * here on an ending of the old session ends this one too, so that nothing done to the old one is
   * lost in the change. The provider-session index moves after the take-over.
   */
  async createSuccessor(
    replaces: { readonly hash: string; readonly record: SessionRecord },
    record: SessionRecord,
    sessionHash: string,
  ): Promise<string[]> {
    // Marked before it is written, so that it is never seen as one more session of the person.
    await this.store.setAdd(
      storeKeys.successors(replaces.hash),
      sessionHash,
      replaces.record.absoluteExpiresAt,
    );
    await this.write(record, sessionHash);
    return this.enforceCap(record, [replaces.hash]);
  }

  /**
   * Removes the session a successor replaces, in one atomic step, and returns what it held.
   * `null` when it had already ended: only one caller can ever get it. An error thrown means this
   * caller did not take it. Once it has, a failure to tidy the indexes is returned, not thrown.
   */
  async takeOver(
    replaces: { readonly hash: string; readonly record: SessionRecord },
    sameProviderSession: boolean,
  ): Promise<{ record: SessionRecord; cleanUpFailure?: unknown } | null> {
    if (sameProviderSession) {
      await this.handOnProviderSession(replaces.hash, replaces.record);
    }
    const raw = await this.store.getAndDelete(storeKeys.session(replaces.hash));
    const taken = raw === null ? null : parseSessionRecord(raw);
    if (taken === null) return null;
    try {
      // The index entry of a shared provider session stays: the successor is written over it.
      if (!sameProviderSession) await this.unindexProviderSession(taken, replaces.hash);
      await this.store.setRemove(storeKeys.userSessions(taken.iss, taken.sub), replaces.hash);
    } catch (cleanUpFailure) {
      return { record: taken, cleanUpFailure };
    }
    return { record: taken };
  }

  async indexProviderSession(record: SessionRecord, sessionHash: string): Promise<void> {
    if (record.kcSid === null) return;
    await this.store.put(
      storeKeys.kcSession(record.iss, record.kcSid),
      sessionHash,
      this.expiresAtMs(record),
    );
  }

  /** The live sessions written to take the place of this one. */
  async successorsOf(hash: string): Promise<{ hash: string; record: SessionRecord }[]> {
    const found: { hash: string; record: SessionRecord }[] = [];
    for (const successor of await this.store.setMembers(storeKeys.successors(hash))) {
      const record = await this.find(successor);
      if (record !== null) found.push({ hash: successor, record });
    }
    return found;
  }

  /**
   * `isBackground`: the request was made by a timer, not by the person, so it is checked like any
   * other and does not extend the idle window (ADR-0011 D5).
   */
  async resolve(
    sessionId: string,
    { isBackground = false }: { readonly isBackground?: boolean } = {},
  ): Promise<ResolvedSession> {
    const hash = hashOf(sessionId);
    const raw = await this.store.get(storeKeys.session(hash));
    if (raw === null) {
      const tombstone = await this.store.get(storeKeys.revoked(hash));
      if (tombstone === null) return { kind: 'none' };
      return tombstone === PROVIDER_REFUSED
        ? { kind: 'refused' }
        : { kind: 'revoked', reason: tombstone };
    }
    const record = parseSessionRecord(raw);
    if (record === null) {
      // A record that fails its schema is never trusted; remove it so it cannot linger.
      await this.store.delete([storeKeys.session(hash)]);
      return { kind: 'none' };
    }
    const nowMs = this.now();
    if (nowMs >= record.absoluteExpiresAt) {
      await this.destroy(hash, record);
      return { kind: 'expired', limit: 'absolute', record };
    }
    if (nowMs >= record.lastSeenAt + this.limits.idleSeconds * 1000) {
      await this.destroy(hash, record);
      return { kind: 'expired', limit: 'idle', record };
    }
    const seen = isBackground ? record : await this.touch(hash, raw, record);
    return { kind: 'active', hash, record: seen };
  }

  /** The stored record behind a session hash, without touching or expiry-checking it. */
  async find(hash: string): Promise<SessionRecord | null> {
    const raw = await this.store.get(storeKeys.session(hash));
    return raw === null ? null : parseSessionRecord(raw);
  }

  /** Loads a session by its cookie value without touching or expiry-checking it (logout, replacement). */
  async peek(sessionId: string): Promise<{ hash: string; record: SessionRecord } | null> {
    const hash = hashOf(sessionId);
    const raw = await this.store.get(storeKeys.session(hash));
    const record = raw === null ? null : parseSessionRecord(raw);
    return record === null ? null : { hash, record };
  }

  /**
   * Keeps the person's choice of company over whatever the record holds by then. `false` when the
   * session has ended meanwhile: it is not brought back.
   */
  async chooseOrganisation(hash: string, organisationId: string): Promise<boolean> {
    const chosen = await this.amend(hash, (record) => ({
      ...record,
      activeOrganisationId: organisationId,
    }));
    return chosen !== null;
  }

  /**
   * Changes a stored session over what it holds now, so that a change another request made is not
   * undone. `null` when the session has ended meanwhile: it is not brought back. A `change` that
   * returns the record it was given writes nothing.
   */
  async amend(
    hash: string,
    change: (record: SessionRecord) => SessionRecord,
  ): Promise<SessionRecord | null> {
    const key = storeKeys.session(hash);
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const raw = await this.store.get(key);
      const record = raw === null ? null : parseSessionRecord(raw);
      if (raw === null || record === null) return null;
      const next = change(record);
      if (next === record) return record;
      const written = await this.store.replaceIfUnchanged(
        key,
        raw,
        JSON.stringify(next),
        this.expiresAtMs(next),
      );
      if (written) return next;
    }
    throw new SessionWriteContendedError();
  }

  /**
   * Destroys a session whose provider session a new sign-in takes over, saying so first: a refresh
   * of the old session still under way must not end it.
   */
  async destroyHandingOn(hash: string, record: SessionRecord): Promise<void> {
    await this.handOnProviderSession(hash, record);
    await this.destroy(hash, record);
  }

  async providerSessionWasHandedOn(hash: string): Promise<boolean> {
    return (await this.store.get(storeKeys.providerSessionHandedOn(hash))) !== null;
  }

  /** Why a session that is gone was ended, when something other than the user ended it. */
  revocationReason(hash: string): Promise<string | null> {
    return this.store.get(storeKeys.revoked(hash));
  }

  /** Removes the record and both index entries. Safe to call twice. */
  async destroy(hash: string, record: SessionRecord): Promise<void> {
    await this.store.delete([storeKeys.session(hash)]);
    await this.unindexProviderSession(record, hash);
    await this.store.setRemove(storeKeys.userSessions(record.iss, record.sub), hash);
  }

  /** Ends a session for a reason other than the user's own logout, leaving a note so their browser learns why. */
  async revoke(hash: string, record: SessionRecord, reason: RevokeReason): Promise<void> {
    await this.endHere(hash, record, reason);
    // Here first, so it has ended whatever the provider does. A provider session that another of
    // our sessions still uses is left alone.
    if (!(await this.providerSessionStillUsed(record))) {
      await this.endAtProvider(hash, record);
    }
  }

  /** Ends a session the provider refused to refresh, leaving the note later requests answer from. */
  async endRefused(hash: string, record: SessionRecord): Promise<void> {
    await this.store.put(storeKeys.revoked(hash), PROVIDER_REFUSED, record.absoluteExpiresAt);
    await this.destroy(hash, record);
    for (const next of await this.successorsOf(hash)) {
      await this.endRefused(next.hash, next.record);
    }
  }

  /** `revoke` without calling the provider, for a session the provider itself has ended. */
  async endHere(hash: string, record: SessionRecord, reason: RevokeReason): Promise<void> {
    await this.destroy(hash, record);
    await this.store.put(storeKeys.revoked(hash), reason, record.absoluteExpiresAt);
    for (const next of await this.successorsOf(hash)) {
      await this.endHere(next.hash, next.record, reason);
    }
  }

  /** The session our provider-session index names, if any. */
  hashForProviderSession(issuer: string, sid: string): Promise<string | null> {
    return this.store.get(storeKeys.kcSession(issuer, sid));
  }

  /** Whether any live session of the identity is on this provider session. */
  async providerSessionInUse(of: {
    readonly iss: string;
    readonly sub: string;
    readonly kcSid: string;
  }): Promise<boolean> {
    return (await this.listFor(of)).some((entry) => entry.record.kcSid === of.kcSid);
  }

  /**
   * Whether another of the person's sessions lives on the same provider session. Ask after the
   * session in question is destroyed: ending the provider session would end those too.
   */
  async providerSessionStillUsed(record: SessionRecord): Promise<boolean> {
    const { iss, sub, kcSid } = record;
    return kcSid !== null && (await this.providerSessionInUse({ iss, sub, kcSid }));
  }

  /** Every live session of the record's identity, oldest first. Index entries with no record are dropped. */
  async listFor(record: Pick<SessionRecord, 'iss' | 'sub'>): Promise<DeviceEntry[]> {
    const indexKey = storeKeys.userSessions(record.iss, record.sub);
    const members = await this.store.setMembers(indexKey);
    const entries: DeviceEntry[] = [];
    for (const hash of members) {
      const raw = await this.store.get(storeKeys.session(hash));
      const parsed = raw === null ? null : parseSessionRecord(raw);
      if (parsed === null) {
        await this.store.setRemove(indexKey, hash);
        continue;
      }
      entries.push({ sessionRef: sessionRefOf(hash), hash, record: parsed });
    }
    return entries.sort((a, b) => a.record.createdAt - b.record.createdAt);
  }

  /** Revokes one other session of the same identity by its handle; false when there is no such session. */
  async revokeOne(
    current: { hash: string; record: SessionRecord },
    sessionRef: string,
    reason: RevokeReason,
  ): Promise<boolean> {
    const target = (await this.listFor(current.record)).find(
      (entry) => entry.sessionRef === sessionRef && entry.hash !== current.hash,
    );
    if (target === undefined) {
      return false;
    }
    await this.revoke(target.hash, target.record, reason);
    return true;
  }

  /** Revokes every session of the identity except `current`; returns how many. */
  async revokeOthers(
    current: { hash: string; record: SessionRecord },
    reason: RevokeReason,
  ): Promise<number> {
    const others = (await this.listFor(current.record)).filter(
      (entry) => entry.hash !== current.hash,
    );
    for (const entry of others) {
      await this.revoke(entry.hash, entry.record, reason);
    }
    return others.length;
  }

  private async write(record: SessionRecord, sessionHash: string): Promise<void> {
    const expireAt = this.expiresAtMs(record);
    await this.store.put(storeKeys.session(sessionHash), JSON.stringify(record), expireAt);
    await this.store.setAdd(storeKeys.userSessions(record.iss, record.sub), sessionHash, expireAt);
  }

  private async handOnProviderSession(hash: string, record: SessionRecord): Promise<void> {
    await this.store.put(storeKeys.providerSessionHandedOn(hash), '1', record.absoluteExpiresAt);
  }

  /** Only while the entry names this session: another may be on the same provider session. */
  private async unindexProviderSession(record: SessionRecord, hash: string): Promise<void> {
    if (record.kcSid === null) return;
    const key = storeKeys.kcSession(record.iss, record.kcSid);
    if ((await this.store.get(key)) === hash) await this.store.delete([key]);
  }

  /**
   * `kept` never counts and is never evicted. A session being stepped up and its successor are one
   * session of the person, and neither is evicted.
   */
  private async enforceCap(record: SessionRecord, kept: readonly string[]): Promise<string[]> {
    const live = await this.listFor(record);
    const successors = new Set<string>();
    const steppingUp = new Set<string>();
    // `kept` too: a session already taken over is no longer listed, and its successors are.
    for (const hash of new Set([...live.map((entry) => entry.hash), ...kept])) {
      for (const next of await this.successorsOf(hash)) {
        successors.add(next.hash);
        steppingUp.add(hash);
      }
    }
    const counted = live.filter(
      (entry) => !kept.includes(entry.hash) && !successors.has(entry.hash),
    );
    // One place is for the session just written; a session it replaces holds none.
    const excess = counted.length + 1 - this.limits.maxSessionsPerIdentity;
    if (excess <= 0) {
      return [];
    }
    const evicted = counted.filter((entry) => !steppingUp.has(entry.hash)).slice(0, excess);
    const ended: string[] = [];
    for (const entry of evicted) {
      // Sign-ins that arrive together pick the same session; only the one that removes it says so.
      if ((await this.store.getAndDelete(storeKeys.session(entry.hash))) === null) continue;
      await this.revoke(entry.hash, entry.record, 'cap_exceeded');
      ended.push(entry.hash);
    }
    return ended;
  }

  private async touch(hash: string, raw: string, record: SessionRecord): Promise<SessionRecord> {
    const nowMs = this.now();
    if (nowMs - record.lastSeenAt < TOUCH_INTERVAL_MS) {
      return record;
    }
    const touched = { ...record, lastSeenAt: nowMs };
    const expireAt = this.expiresAtMs(touched);
    // Only over what was read: a session ended meanwhile is not resurrected, and a change another
    // request made is not undone. The next request refreshes the timer then.
    const written = await this.store.replaceIfUnchanged(
      storeKeys.session(hash),
      raw,
      JSON.stringify(touched),
      expireAt,
    );
    if (written) {
      if (touched.kcSid !== null) {
        await this.store.replaceIfExists(
          storeKeys.kcSession(touched.iss, touched.kcSid),
          hash,
          expireAt,
        );
      }
      await this.store.setAdd(storeKeys.userSessions(touched.iss, touched.sub), hash, expireAt);
    }
    return touched;
  }
}
