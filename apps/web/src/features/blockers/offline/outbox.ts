import { ApiError } from '../../../api/errors';
import type { DraftBackend, DraftState, KeptDraft } from './backend';

export const MAX_DRAFTS = 20;
/** Somebody else's drafts stay this long for their writer to come back. */
export const STALE_AFTER_MS = 14 * 24 * 3_600_000;

export class OutboxFullError extends Error {
  constructor() {
    super('No room for another draft on this device.');
    this.name = 'OutboxFullError';
  }
}

export interface Draft<T> {
  readonly clientId: string;
  readonly projectId: string;
  readonly state: DraftState;
  readonly problemCode: string | null;
  readonly updatedAt: number;
  /** `null`: sealed under a key that is gone. It can only be removed. */
  readonly content: T | null;
}

export interface Holder {
  readonly owner: string;
  readonly key: CryptoKey;
}

/** The key as the server gives it, made into one the page cannot read back out. */
export function draftKey(base64: string): Promise<CryptoKey> {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** No answer, a session to renew, a busy or failing server: the draft is as good as it was. */
function mayWait(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  const { status } = error;
  return status === undefined || status === 401 || status === 429 || status >= 500 || status < 400;
}

/** One send at a time, across the tabs of this browser where it can say so. */
function alone(work: () => Promise<void>): Promise<void> {
  const locks = (navigator as { locks?: LockManager }).locks;
  return locks === undefined ? work() : locks.request('pm.drafts.send', work);
}

/** The drafts of one person on this device (docs/design/offline-drafts.md). */
export class Outbox<T> {
  private sending: Promise<void> | undefined;

  constructor(
    private readonly backend: DraftBackend,
    private readonly holder: Holder,
    private readonly now: () => number = Date.now,
  ) {}

  async list(): Promise<readonly Draft<T>[]> {
    const mine = await this.mine();
    return Promise.all(
      mine
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .map(async (kept) => ({
          clientId: kept.clientId,
          projectId: kept.projectId,
          state: kept.state,
          problemCode: kept.problemCode,
          updatedAt: kept.updatedAt,
          content: await this.open(kept),
        })),
    );
  }

  async save(clientId: string, projectId: string, content: T, state: DraftState): Promise<void> {
    const mine = await this.mine();
    if (mine.length >= MAX_DRAFTS && !mine.some((kept) => kept.clientId === clientId)) {
      throw new OutboxFullError();
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: place(this.holder.owner, clientId) },
      this.holder.key,
      new TextEncoder().encode(JSON.stringify(content)),
    );
    await this.backend.put({
      clientId,
      owner: this.holder.owner,
      projectId,
      state,
      problemCode: null,
      updatedAt: this.now(),
      iv,
      sealed,
    });
  }

  remove(clientId: string): Promise<void> {
    return this.backend.delete(clientId);
  }

  /** Offers every finished draft, oldest first. A second call joins the one that runs. */
  send(deliver: (draft: Draft<T> & { readonly content: T }) => Promise<void>): Promise<void> {
    this.sending ??= alone(() => this.sendEach(deliver)).finally(() => {
      this.sending = undefined;
    });
    return this.sending;
  }

  async prune(): Promise<void> {
    const before = this.now() - STALE_AFTER_MS;
    for (const kept of await this.backend.all()) {
      if (kept.owner !== this.holder.owner && kept.updatedAt < before) {
        await this.backend.delete(kept.clientId);
      }
    }
  }

  private async sendEach(
    deliver: (draft: Draft<T> & { readonly content: T }) => Promise<void>,
  ): Promise<void> {
    for (const draft of await this.list()) {
      const { content } = draft;
      if (draft.state !== 'waiting' || content === null) continue;
      try {
        await deliver({ ...draft, content });
        await this.backend.delete(draft.clientId);
      } catch (error) {
        if (mayWait(error)) continue;
        const kept = (await this.mine()).find((each) => each.clientId === draft.clientId);
        if (kept !== undefined) {
          await this.backend.put({
            ...kept,
            state: 'refused',
            problemCode: (error as ApiError).code,
          });
        }
      }
    }
  }

  private async mine(): Promise<KeptDraft[]> {
    return (await this.backend.all()).filter((kept) => kept.owner === this.holder.owner);
  }

  private async open(kept: KeptDraft): Promise<T | null> {
    try {
      const clear = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: kept.iv, additionalData: place(kept.owner, kept.clientId) },
        this.holder.key,
        kept.sealed,
      );
      return JSON.parse(new TextDecoder().decode(clear)) as T;
    } catch {
      return null;
    }
  }
}

/** Sealed to its owner and its id: moved to another, it does not open. */
const place = (owner: string, clientId: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(`${owner}:${clientId}`);
