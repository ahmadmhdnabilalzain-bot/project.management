import {
  attachmentSchema,
  PROBLEM_CODES,
  raisedBlockerSchema,
  type RaiseBlockerRequest,
  uploadSlotSchema,
} from '@pm/contracts';
import { z } from 'zod';
import { type Api, ApiError } from './api';
import { type Clock, type Fetch, parseJson, type Store } from './ports';
import { serial } from './serial';
import { OfflineError, SignedOutError } from './session';

/** The limits of the web's offline drafts, so that one rule is learnt once. */
export const LIMITS = {
  entries: 20,
  photos: 8,
  photoBytes: 10 * 1024 * 1024,
  totalBytes: 60 * 1024 * 1024,
} as const;
/** The refusal kept on an entry whose photo the server will not take. */
export const PHOTO_REFUSED = 'PHOTO_REFUSED';

const photoSchema = z.object({
  id: z.uuid(),
  bytes: z.number(),
  sent: z.boolean(),
  /** Raised when storage refuses the address given: the same key would give it again. */
  attempt: z.int().default(0),
});
type KeptPhoto = z.infer<typeof photoSchema>;
const entrySchema = z.object({
  /** The record's `clientId`: sending twice creates one blocker. */
  id: z.uuid(),
  projectId: z.uuid(),
  /** `userId:organisationId` */
  writer: z.string(),
  writtenAt: z.number(),
  request: z.record(z.string(), z.unknown()),
  photos: z.array(photoSchema),
  /** Set once the blocker exists and only photos are left. */
  blockerId: z.uuid().nullable(),
  /** The code of a refusal that will not pass by waiting. */
  refused: z.string().nullable(),
});
export type Entry = z.infer<typeof entrySchema>;

/** Kept work that no longer parses and cannot be sent. */
export interface Unreadable {
  readonly id: string;
  readonly text: string;
  /** Null when not even that can be read. */
  readonly writer: string | null;
}

const writerSchema = z.object({ writer: z.string() });

const PHOTO_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

export class OutboxFullError extends Error {
  constructor(readonly limit: keyof typeof LIMITS) {
    super(`Too much unsent work: ${limit}`);
    this.name = 'OutboxFullError';
  }
}

/** A re-encoded photo: JPEG, without metadata. */
export interface Photo {
  readonly id: string;
  readonly base64: string;
}

export interface PhotoCodec {
  bytes(base64: string): Uint8Array<ArrayBuffer>;
  sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
}

const entryKey = (id: string) => `outbox:${id}`;
const photoKey = (id: string) => `photo:${id}`;
const sizeOf = (base64: string) => Math.floor((base64.replaceAll('=', '').length * 3) / 4);

export class Outbox {
  private running: Promise<void> | null = null;
  /** Sending and discarding take turns, so that a send cannot write a discarded entry back. */
  private readonly turn = serial();

  constructor(
    private readonly deps: {
      readonly store: Store;
      readonly now: Clock;
      readonly fetch: Fetch;
      readonly codec: PhotoCodec;
    },
  ) {}

  /** Everything kept, whoever wrote it: what can be read, oldest first, and what cannot. */
  private async all(): Promise<{ entries: Entry[]; unreadable: Unreadable[] }> {
    const { store } = this.deps;
    const keys = await store.keys('outbox:');
    const kept = await Promise.all(keys.map(async (key) => ({ key, text: await store.read(key) })));
    const entries: Entry[] = [];
    const unreadable: Unreadable[] = [];
    for (const { key, text } of kept) {
      // Removed since its key was listed.
      if (text === null) continue;
      const entry = parseJson(text, (raw) => entrySchema.parse(raw));
      if (entry === null) {
        const writer = parseJson(text, (raw) => writerSchema.parse(raw))?.writer ?? null;
        unreadable.push({ id: key.slice(entryKey('').length), text, writer });
      } else entries.push(entry);
    }
    return { entries: entries.sort((a, b) => a.writtenAt - b.writtenAt), unreadable };
  }

  /** Only the writer sees their own; another person's is not shown to anybody. */
  async list(writer: string): Promise<Entry[]> {
    return (await this.all()).entries.filter((entry) => entry.writer === writer);
  }

  /**
   * The ids this person may see: their own, and those whose writer cannot be told. Nothing written
   * in them is shown.
   */
  async unreadable(writer: string): Promise<string[]> {
    const { unreadable } = await this.all();
    return unreadable.filter((one) => (one.writer ?? writer) === writer).map((one) => one.id);
  }

  async add(
    writer: string,
    projectId: string,
    request: RaiseBlockerRequest,
    photos: readonly Photo[],
  ): Promise<void> {
    const kept = await this.list(writer);
    const sizes = photos.map((photo) => sizeOf(photo.base64));
    if (kept.length >= LIMITS.entries) throw new OutboxFullError('entries');
    if (photos.length > LIMITS.photos) throw new OutboxFullError('photos');
    if (sizes.some((size) => size > LIMITS.photoBytes)) throw new OutboxFullError('photoBytes');
    const held = kept.flatMap((entry) => entry.photos).reduce((sum, photo) => sum + photo.bytes, 0);
    if (sizes.reduce((sum, size) => sum + size, held) > LIMITS.totalBytes) {
      throw new OutboxFullError('totalBytes');
    }
    try {
      // Photos first: an entry never points at a photo that was not written.
      for (const photo of photos) await this.deps.store.write(photoKey(photo.id), photo.base64);
      await this.save({
        id: request.clientId,
        projectId,
        writer,
        writtenAt: this.deps.now(),
        request,
        photos: photos.map((photo, index) => ({
          id: photo.id,
          bytes: sizes[index] ?? 0,
          sent: false,
          attempt: 0,
        })),
        blockerId: null,
        refused: null,
      });
    } catch (error) {
      // Nothing would list or count these: they go with the entry that was not written.
      for (const photo of photos) await this.deps.store.remove(photoKey(photo.id));
      throw error;
    }
  }

  /**
   * What must stay when this person signs out: what others wrote is never removed by them. With no
   * person signed in, nobody has said whose work may go, so everything unsent stays. What cannot be
   * read stays too, and with it every photo that is not the leaving person's: one may be its own.
   */
  async keysToKeep(writer: string | null): Promise<string[]> {
    const { entries, unreadable } = await this.all();
    const others = entries.filter((entry) => entry.writer !== writer);
    const kept = [
      ...others.map((entry) => entryKey(entry.id)),
      ...others.flatMap((entry) => entry.photos.map((photo) => photoKey(photo.id))),
    ];
    if (unreadable.length === 0) return kept;
    const leaving = new Set(
      entries
        .filter((entry) => entry.writer === writer)
        .flatMap((entry) => entry.photos.map((photo) => photoKey(photo.id))),
    );
    const photos = (await this.deps.store.keys(photoKey(''))).filter((key) => !leaving.has(key));
    return [...new Set([...kept, ...unreadable.map((one) => entryKey(one.id)), ...photos])];
  }

  /**
   * Only by a person's own choice, and never another person's. The photos it names go with it, unless a readable entry uses
   * them; a new entry's photos cannot be named in it.
   */
  discardUnreadable(writer: string, id: string): Promise<void> {
    return this.turn(async () => {
      const { entries, unreadable } = await this.all();
      const chosen = unreadable.find((one) => one.id === id && (one.writer ?? writer) === writer);
      if (chosen === undefined) return;
      const used = new Set(entries.flatMap((entry) => entry.photos.map((photo) => photo.id)));
      for (const photo of chosen.text.match(PHOTO_ID) ?? []) {
        if (!used.has(photo)) await this.deps.store.remove(photoKey(photo));
      }
      await this.deps.store.remove(entryKey(id));
    });
  }

  discard(writer: string, id: string): Promise<void> {
    return this.turn(async () => {
      const entry = (await this.list(writer)).find((own) => own.id === id);
      if (entry !== undefined) await this.remove(entry);
    });
  }

  /** Sends what waits, one at a time in the order written. A second call joins the first. */
  send(api: Api, writer: string): Promise<void> {
    this.running ??= this.turn(() => this.run(api, writer)).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(api: Api, writer: string): Promise<void> {
    for (const entry of await this.list(writer)) {
      if (entry.refused !== null) continue;
      try {
        await this.sendOne(api, entry);
      } catch (error) {
        // Nothing later can be sent either: wait, and keep the order.
        if (error instanceof OfflineError || error instanceof SignedOutError) return;
        if (!(error instanceof ApiError)) throw error;
        if (error.passes || error.code === PROBLEM_CODES.actingAsChanged) return;
        // On the latest copy: what already arrived stays recorded.
        const latest = (await this.list(writer)).find((own) => own.id === entry.id);
        if (latest !== undefined) await this.save({ ...latest, refused: error.code });
      }
    }
  }

  private async sendOne(api: Api, entry: Entry): Promise<void> {
    const base = `/v1/projects/${entry.projectId}`;
    let current = entry;
    if (current.blockerId === null) {
      const raised = await api.call(`${base}/blockers`, raisedBlockerSchema, {
        method: 'POST',
        body: current.request,
        actingAs: current.writer,
      });
      current = { ...current, blockerId: raised.blockerId };
      await this.save(current);
    }
    for (const photo of current.photos.filter((one) => !one.sent)) {
      current = await this.upload(api, current, photo);
    }
    await this.remove(current);
  }

  /** Returns the entry as it now is. Throws when the photo has to wait. */
  private async upload(api: Api, entry: Entry, photo: KeptPhoto): Promise<Entry> {
    const base64 = await this.deps.store.read(photoKey(photo.id));
    if (base64 === null) return entry;
    const attachments = `/v1/projects/${entry.projectId}/attachments`;
    const bytes = this.deps.codec.bytes(base64);
    const slot = await api.call(attachments, uploadSlotSchema, {
      method: 'POST',
      actingAs: entry.writer,
      // The server answers the same key with the same slot, so a retry adds no second file.
      idempotencyKey: photo.attempt === 0 ? photo.id : `${photo.id}-${String(photo.attempt)}`,
      body: {
        recordType: 'blocker',
        recordId: entry.blockerId,
        filename: `${photo.id}.jpg`,
        contentType: 'image/jpeg',
        sizeBytes: bytes.length,
      },
    });
    let stored: Response;
    try {
      stored = await this.deps.fetch(slot.upload.url, {
        method: 'PUT',
        headers: slot.upload.headers,
        body: bytes,
      });
    } catch (cause) {
      throw new OfflineError({ cause });
    }
    if (!stored.ok) return this.refusedByStorage(api, entry, photo, slot.attachment.id);
    await api.call(`${attachments}/${slot.attachment.id}/complete`, attachmentSchema, {
      method: 'POST',
      actingAs: entry.writer,
      body: { sha256: await this.deps.codec.sha256(bytes) },
    });
    return this.saveSent(entry, photo.id);
  }

  /**
   * An address lives a few minutes. Either the server already has this photo (the answer to the
   * last step was lost), or the next run asks for a new address; the unused one is swept.
   */
  private async refusedByStorage(
    api: Api,
    entry: Entry,
    photo: KeptPhoto,
    attachmentId: string,
  ): Promise<Entry> {
    const known = await api.call(
      `/v1/projects/${entry.projectId}/attachments/${attachmentId}`,
      attachmentSchema,
    );
    // Refused for what it is: the entry stays, shown with the reason.
    if (known.status === 'infected' || known.status === 'rejected') {
      throw new ApiError(422, PHOTO_REFUSED);
    }
    // `deleted`: the server swept the unused place, so it does not have the photo.
    if (known.status !== 'pending_upload' && known.status !== 'deleted') {
      return this.saveSent(entry, photo.id);
    }
    await this.saveWith(entry, photo.id, { attempt: photo.attempt + 1 });
    throw new OfflineError();
  }

  private saveSent(entry: Entry, photoId: string): Promise<Entry> {
    return this.saveWith(entry, photoId, { sent: true });
  }

  private async saveWith(
    entry: Entry,
    photoId: string,
    change: Partial<KeptPhoto>,
  ): Promise<Entry> {
    const photos = entry.photos.map((one) => (one.id === photoId ? { ...one, ...change } : one));
    const next = { ...entry, photos };
    await this.save(next);
    return next;
  }

  private async save(entry: Entry): Promise<void> {
    await this.deps.store.write(entryKey(entry.id), JSON.stringify(entry));
  }

  private async remove(entry: Entry): Promise<void> {
    for (const photo of entry.photos) await this.deps.store.remove(photoKey(photo.id));
    await this.deps.store.remove(entryKey(entry.id));
  }
}
