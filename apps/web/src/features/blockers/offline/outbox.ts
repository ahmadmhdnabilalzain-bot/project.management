import { PROBLEM_CODES } from '@pm/contracts';
import { ApiError } from '../../../api/errors';
import type { DraftBackend, DraftState, KeptDraft } from './backend';

export const MAX_DRAFTS = 20;
/** Somebody else's drafts stay this long for their writer to come back. */
export const STALE_AFTER_MS = 14 * 24 * 3_600_000;

export const MAX_PHOTOS = 8;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Everything kept together: a phone has to have room for it. */
export const MAX_KEPT_BYTES = 60 * 1024 * 1024;

export class OutboxFullError extends Error {
  constructor(readonly limit: 'drafts' | 'photoCount' | 'photoSize' | 'bytes' = 'drafts') {
    super(`No room on this device: ${limit}.`);
    this.name = 'OutboxFullError';
  }
}

export interface Photo {
  readonly photoId: string;
  readonly type: string;
  readonly bytes: ArrayBuffer;
}

/** A finished draft as it is offered to the server. */
export type Outgoing<T> = Draft<T> & {
  readonly content: T;
  readonly photos: readonly Photo[];
  /** The server has it: it is not offered again. */
  readonly photoSent: (photoId: string) => Promise<void>;
};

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

/** The session is no longer the writer's: nothing more is sent, and nothing is marked refused. */
export class WriterChangedError extends Error {
  constructor() {
    super('Signed in as somebody else.');
    this.name = 'WriterChangedError';
  }
}

export const isWriterChanged = (error: unknown): boolean =>
  error instanceof WriterChangedError ||
  (error instanceof ApiError && error.code === PROBLEM_CODES.actingAsChanged);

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
    await this.backend.put({
      clientId,
      projectId,
      state,
      problemCode: null,
      ...(await this.seal(clientId, new TextEncoder().encode(JSON.stringify(content)))),
    });
  }

  async addPhoto(
    draftId: string,
    projectId: string,
    photoId: string,
    photo: { readonly type: string; readonly bytes: ArrayBuffer },
  ): Promise<void> {
    if (photo.bytes.byteLength > MAX_PHOTO_BYTES) throw new OutboxFullError('photoSize');
    const all = await this.backend.all();
    if (all.filter((kept) => kept.draftId === draftId).length >= MAX_PHOTOS) {
      throw new OutboxFullError('photoCount');
    }
    const used = all.reduce((total, kept) => total + kept.sealed.byteLength, 0);
    if (used + photo.bytes.byteLength > MAX_KEPT_BYTES) throw new OutboxFullError('bytes');
    // The type, then the bytes: a photo is not turned into text to be sealed.
    const head = new TextEncoder().encode(`${photo.type}\n`);
    const clear = new Uint8Array(head.length + photo.bytes.byteLength);
    clear.set(head);
    clear.set(new Uint8Array(photo.bytes), head.length);
    await this.backend.put({
      clientId: photoId,
      draftId,
      projectId,
      state: 'writing',
      problemCode: null,
      ...(await this.seal(photoId, clear)),
    });
  }

  async photosOf(draftId: string): Promise<readonly Photo[]> {
    const kept = (await this.owned()).filter((each) => each.draftId === draftId);
    const photos = await Promise.all(
      kept
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .map(async (each) => {
          const clear = await this.unseal(each);
          if (clear === null) return null;
          const end = clear.indexOf(10);
          return {
            photoId: each.clientId,
            type: new TextDecoder().decode(clear.subarray(0, end)),
            bytes: clear.slice(end + 1).buffer,
          };
        }),
    );
    return photos.filter((photo) => photo !== null);
  }

  /** A draft with its photos, or one photo. */
  async remove(clientId: string): Promise<void> {
    for (const kept of await this.backend.all()) {
      if (kept.draftId === clientId) await this.backend.delete(kept.clientId);
    }
    await this.backend.delete(clientId);
  }

  /** `userId:organisationId` of whose drafts these are. */
  get owner(): string {
    return this.holder.owner;
  }

  /** Offers every finished draft, oldest first. A second call joins the one that runs. */
  send(deliver: (draft: Outgoing<T>) => Promise<void>): Promise<void> {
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

  private async sendEach(deliver: (draft: Outgoing<T>) => Promise<void>): Promise<void> {
    for (const draft of await this.list()) {
      const { content } = draft;
      if (draft.state !== 'waiting' || content === null) continue;
      try {
        await deliver({
          ...draft,
          content,
          photos: await this.photosOf(draft.clientId),
          photoSent: (photoId) => this.backend.delete(photoId),
        });
        await this.remove(draft.clientId);
      } catch (error) {
        if (isWriterChanged(error)) return;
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

  /** Drafts and photos of this person. */
  private async owned(): Promise<KeptDraft[]> {
    return (await this.backend.all()).filter((kept) => kept.owner === this.holder.owner);
  }

  private async mine(): Promise<KeptDraft[]> {
    return (await this.owned()).filter((kept) => kept.draftId === undefined);
  }

  private async seal(id: string, clear: Uint8Array<ArrayBuffer>) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: place(this.holder.owner, id) },
      this.holder.key,
      clear,
    );
    return { owner: this.holder.owner, updatedAt: this.now(), iv, sealed };
  }

  private async unseal(kept: KeptDraft): Promise<Uint8Array<ArrayBuffer> | null> {
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: kept.iv, additionalData: place(kept.owner, kept.clientId) },
          this.holder.key,
          kept.sealed,
        ),
      );
    } catch {
      return null;
    }
  }

  private async open(kept: KeptDraft): Promise<T | null> {
    const clear = await this.unseal(kept);
    return clear === null ? null : (JSON.parse(new TextDecoder().decode(clear)) as T);
  }
}

/** Sealed to its owner and its id: moved to another, it does not open. */
const place = (owner: string, clientId: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(`${owner}:${clientId}`);
