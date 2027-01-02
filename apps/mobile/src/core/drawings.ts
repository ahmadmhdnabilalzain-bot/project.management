import { drawingDetailSchema, drawingFileSchema } from '@pm/contracts';
import { z } from 'zod';
import { type Api, ApiError } from './api';
import { ConnectError } from './installation';
import { OWNER_KEY } from './owner';
import { type Clock, DAY_MS, type Fetch, readJson, type Store } from './ports';
import { isSafeUrl } from './safe-url';
import { serial } from './serial';
import { OfflineError, SignedOutError } from './session';

/** A sheet nobody has opened for this long is removed. */
const UNOPENED_MS = 30 * DAY_MS;

/** A copy not confirmed as current for this long is kept but not shown. */
const UNCHECKED_MS = 7 * DAY_MS;
/** How far the phone's clock may be set back by itself without counting as turned back. */
const CLOCK_SLACK_MS = 5 * 60_000;

/** The server answers, but storage would not hand over this one file. */
export class StorageRefusedError extends Error {
  constructor(readonly status: number) {
    super(`Storage answered ${String(status)}`);
    this.name = 'StorageRefusedError';
  }
}

const keptSchema = z.object({
  projectId: z.uuid(),
  drawingId: z.uuid(),
  revisionId: z.uuid(),
  ref: z.string(),
  title: z.string(),
  code: z.string(),
  contentType: z.string(),
  /** When the server last confirmed this is the current sheet. */
  checkedAt: z.number(),
  openedAt: z.number(),
  /** A newer revision exists and could not be fetched. */
  superseded: z.boolean(),
});
export type KeptDrawing = z.infer<typeof keptSchema>;

const metaKey = (drawingId: string) => `drawing:${drawingId}`;
/** One key per revision: new bytes never lie under the label of the old ones. */
const sheetsOf = (drawingId: string) => `sheet:${drawingId}:`;
const sheetKey = (kept: KeptDrawing) => `${sheetsOf(kept.drawingId)}${kept.revisionId}`;

export interface Sheet {
  readonly kept: KeptDrawing;
  readonly base64: string;
}

/** What is on the phone of one drawing. `base64` is null while the copy is locked. */
export interface HeldSheet {
  readonly kept: KeptDrawing;
  readonly base64: string | null;
}

export class Drawings {
  /** Changes to what is kept take turns: none works on a label another is rewriting. */
  private readonly turn = serial();
  private readonly listeners = new Set<() => void>();
  private refreshing: Promise<boolean> | null = null;

  constructor(
    private readonly deps: {
      readonly store: Store;
      readonly now: Clock;
      readonly fetch: Fetch;
      readonly base64: (bytes: ArrayBuffer) => string;
    },
  ) {}

  /** Calls back when a kept sheet changes, other than by being opened. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async list(): Promise<KeptDrawing[]> {
    const keys = await this.deps.store.keys('drawing:');
    const kept = await Promise.all(keys.map((key) => this.read(key.slice(metaKey('').length))));
    return kept
      .filter((one): one is KeptDrawing => one !== null)
      .sort((a, b) => a.ref.localeCompare(b.ref));
  }

  open(drawingId: string): Promise<HeldSheet | null> {
    return this.turn(async () => {
      const kept = await this.read(drawingId);
      if (kept === null) return null;
      const unchecked = this.deps.now() - kept.checkedAt;
      if (unchecked > UNCHECKED_MS || unchecked < -CLOCK_SLACK_MS) return { kept, base64: null };
      const base64 = await this.deps.store.read(sheetKey(kept));
      if (base64 === null) return null;
      await this.write({ ...kept, openedAt: this.deps.now() });
      return { kept, base64 };
    });
  }

  /** With a signal, whoever may view a sheet sees it; nothing of it stays on the phone. */
  view(api: Api, projectId: string, drawingId: string): Promise<Sheet> {
    return this.fetchSheet(api, projectId, drawingId, 'inline');
  }

  /**
   * Keeps the current revision on the phone. This is taking a copy, so it asks for the file as a
   * download and the server refuses a person who may only view (403).
   */
  async keep(api: Api, projectId: string, drawingId: string): Promise<KeptDrawing> {
    const { sheet, owner } = await this.copy(api, projectId, drawingId);
    return this.turn(() => this.commit(sheet, owner));
  }

  private async copy(api: Api, projectId: string, drawingId: string) {
    const owner = await this.deps.store.read(OWNER_KEY);
    const sheet = await this.fetchSheet(api, projectId, drawingId, 'attachment');
    return { sheet, owner };
  }

  /** Runs `work` while no sheet is being written or removed. */
  hold<T>(work: () => Promise<T>): Promise<T> {
    return this.turn(work);
  }

  remove(drawingId: string): Promise<void> {
    return this.turn(() => this.erase(drawingId));
  }

  /**
   * On each reconnection: newer sheets replace old ones, and lost access removes them. Answers
   * whether every sheet could be checked; a second call joins the first.
   */
  refresh(api: Api): Promise<boolean> {
    this.refreshing ??= this.checkAll(api).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async checkAll(api: Api): Promise<boolean> {
    // Expiry needs no signal, so it is not left to the checks that stop without one.
    for (const kept of await this.list()) {
      if (this.deps.now() - kept.openedAt > UNOPENED_MS) await this.remove(kept.drawingId);
    }
    let complete = true;
    for (const kept of await this.list()) {
      try {
        await this.check(api, kept);
      } catch (error) {
        if (error instanceof OfflineError) return false;
        // This one stays marked as it is; the others are still checked.
        if (error instanceof StorageRefusedError) {
          complete = false;
          continue;
        }
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 404 || error.status === 403) await this.remove(kept.drawingId);
        else if (error.passes) complete = false;
        else throw error;
      }
    }
    return complete;
  }

  private async check(api: Api, kept: KeptDrawing): Promise<void> {
    const drawing = await api.call(
      `/v1/projects/${kept.projectId}/drawings/${kept.drawingId}`,
      drawingDetailSchema,
    );
    // Withdrawn, or replaced by a revision this company was not given (which reads as no current
    // one). Either way the server gives no file for the kept revision, so the right to hold it can
    // no longer be asked: the copy goes.
    if (drawing.currentRevision === null) {
      await this.remove(kept.drawingId);
      return;
    }
    if (drawing.currentRevision.id === kept.revisionId) {
      // The right to hold a copy can be taken away while the sheet stays the same.
      await api.call(
        `/v1/projects/${kept.projectId}/drawings/${kept.drawingId}/revisions/${kept.revisionId}/file?disposition=attachment`,
        drawingFileSchema,
      );
      await this.change(kept.drawingId, { checkedAt: this.deps.now(), superseded: false });
      return;
    }
    // Marked first: if the new sheet does not arrive, the old one never looks current.
    await this.change(kept.drawingId, { superseded: true });
    const { sheet, owner } = await this.copy(api, kept.projectId, kept.drawingId);
    await this.turn(async () => {
      // The person may have removed it while the new sheet was on its way.
      if ((await this.read(kept.drawingId)) !== null) await this.commit(sheet, owner);
    });
  }

  private async fetchSheet(
    api: Api,
    projectId: string,
    drawingId: string,
    disposition: 'inline' | 'attachment',
  ): Promise<Sheet> {
    const base = `/v1/projects/${projectId}/drawings/${drawingId}`;
    const drawing = await api.call(base, drawingDetailSchema);
    const revision = drawing.currentRevision;
    if (revision === null) throw new ApiError(404, 'NOT_FOUND');
    const file = await api.call(
      `${base}/revisions/${revision.id}/file?disposition=${disposition}`,
      drawingFileSchema,
    );
    if (!isSafeUrl(new URL(file.url))) throw new ConnectError('insecure');
    const reached = async <T>(work: () => Promise<T>): Promise<T> => {
      try {
        return await work();
      } catch (cause) {
        throw new OfflineError({ cause });
      }
    };
    const response = await reached(() => this.deps.fetch(file.url));
    if (!response.ok) throw new StorageRefusedError(response.status);
    const bytes = await reached(() => response.arrayBuffer());
    const now = this.deps.now();
    return {
      kept: {
        projectId,
        drawingId,
        revisionId: revision.id,
        ref: drawing.ref,
        title: drawing.titleEn ?? drawing.titleAr ?? '',
        code: revision.code,
        contentType: file.contentType,
        checkedAt: now,
        openedAt: now,
        superseded: false,
      },
      base64: this.deps.base64(bytes),
    };
  }

  /** The bytes first, then the label that names them, then the bytes nothing names any more. */
  private async commit({ kept, base64 }: Sheet, owner: string | null): Promise<KeptDrawing> {
    const { store } = this.deps;
    // The phone changed hands while the sheet was on its way.
    if ((await store.read(OWNER_KEY)) !== owner) throw new SignedOutError();
    const earlier = await this.read(kept.drawingId);
    const next = { ...kept, openedAt: earlier?.openedAt ?? kept.openedAt };
    await store.write(sheetKey(next), base64);
    if ((await store.read(OWNER_KEY)) !== owner) {
      await store.remove(sheetKey(next));
      throw new SignedOutError();
    }
    await this.write(next);
    for (const key of await store.keys(sheetsOf(next.drawingId))) {
      if (key !== sheetKey(next)) await store.remove(key);
    }
    this.changed();
    return next;
  }

  private change(drawingId: string, change: Partial<KeptDrawing>): Promise<void> {
    return this.turn(async () => {
      const kept = await this.read(drawingId);
      // Removed in the meantime: it stays removed.
      if (kept === null) return;
      await this.write({ ...kept, ...change });
      this.changed();
    });
  }

  private async erase(drawingId: string): Promise<void> {
    const { store } = this.deps;
    await store.remove(metaKey(drawingId));
    for (const key of await store.keys(sheetsOf(drawingId))) await store.remove(key);
    this.changed();
  }

  private read(drawingId: string): Promise<KeptDrawing | null> {
    return readJson(this.deps.store, metaKey(drawingId), (raw) => keptSchema.parse(raw));
  }

  private async write(kept: KeptDrawing): Promise<void> {
    await this.deps.store.write(metaKey(kept.drawingId), JSON.stringify(kept));
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
