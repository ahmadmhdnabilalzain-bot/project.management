import { drawingDetailSchema, drawingFileSchema } from '@pm/contracts';
import { z } from 'zod';
import { type Api, ApiError } from './api.js';
import { type Clock, DAY_MS, type Fetch, readJson, type Store } from './ports.js';
import { OfflineError } from './session.js';

/** A sheet nobody has opened for this long is removed. */
const UNOPENED_MS = 30 * DAY_MS;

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
const fileKey = (drawingId: string) => `sheet:${drawingId}`;

export class Drawings {
  constructor(
    private readonly deps: {
      readonly store: Store;
      readonly now: Clock;
      readonly fetch: Fetch;
      readonly base64: (bytes: ArrayBuffer) => string;
    },
  ) {}

  async list(): Promise<KeptDrawing[]> {
    const { store } = this.deps;
    const keys = await store.keys('drawing:');
    const kept = await Promise.all(
      keys.map((key) => readJson(store, key, (raw) => keptSchema.parse(raw))),
    );
    return kept
      .filter((one): one is KeptDrawing => one !== null)
      .sort((a, b) => a.ref.localeCompare(b.ref));
  }

  async open(drawingId: string): Promise<{ kept: KeptDrawing; base64: string } | null> {
    const kept = (await this.list()).find((one) => one.drawingId === drawingId);
    const base64 = await this.deps.store.read(fileKey(drawingId));
    if (kept === undefined || base64 === null) return null;
    await this.save({ ...kept, openedAt: this.deps.now() });
    return { kept, base64 };
  }

  /**
   * Keeps the current revision on the phone. This is taking a copy, so it asks for the file as a
   * download and the server refuses a person who may only view (403).
   */
  async keep(api: Api, projectId: string, drawingId: string): Promise<KeptDrawing> {
    const base = `/v1/projects/${projectId}/drawings/${drawingId}`;
    const drawing = await api.call(base, drawingDetailSchema);
    const revision = drawing.currentRevision;
    if (revision === null) throw new ApiError(404, 'NOT_FOUND');
    const file = await api.call(
      `${base}/revisions/${revision.id}/file?disposition=attachment`,
      drawingFileSchema,
    );
    let bytes: ArrayBuffer;
    try {
      const response = await this.deps.fetch(file.url);
      if (!response.ok) throw new Error(`storage answered ${String(response.status)}`);
      bytes = await response.arrayBuffer();
    } catch (cause) {
      throw new OfflineError({ cause });
    }
    const now = this.deps.now();
    const kept: KeptDrawing = {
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
    };
    await this.deps.store.write(fileKey(drawingId), this.deps.base64(bytes));
    await this.save(kept);
    return kept;
  }

  async remove(drawingId: string): Promise<void> {
    await this.deps.store.remove(metaKey(drawingId));
    await this.deps.store.remove(fileKey(drawingId));
  }

  /** On each reconnection: newer sheets replace old ones, and lost access removes them. */
  async refresh(api: Api): Promise<void> {
    for (const kept of await this.list()) {
      if (this.deps.now() - kept.openedAt > UNOPENED_MS) {
        await this.remove(kept.drawingId);
        continue;
      }
      try {
        await this.check(api, kept);
      } catch (error) {
        if (error instanceof OfflineError) return;
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 404 || error.status === 403) await this.remove(kept.drawingId);
        else if (!error.passes) throw error;
      }
    }
  }

  private async check(api: Api, kept: KeptDrawing): Promise<void> {
    const drawing = await api.call(
      `/v1/projects/${kept.projectId}/drawings/${kept.drawingId}`,
      drawingDetailSchema,
    );
    // Withdrawn: there is no current sheet to hold.
    if (drawing.currentRevision === null) {
      await this.remove(kept.drawingId);
      return;
    }
    // A newer published revision that this company was not given.
    if (drawing.publishedRevisionWithheld) {
      await this.save({ ...kept, superseded: true });
      return;
    }
    if (drawing.currentRevision.id === kept.revisionId) {
      // The right to hold a copy can be taken away while the sheet stays the same.
      await api.call(
        `/v1/projects/${kept.projectId}/drawings/${kept.drawingId}/revisions/${kept.revisionId}/file?disposition=attachment`,
        drawingFileSchema,
      );
      await this.save({ ...kept, checkedAt: this.deps.now(), superseded: false });
      return;
    }
    // Marked first: if the new sheet does not arrive, the old one never looks current.
    await this.save({ ...kept, superseded: true });
    const fresh = await this.keep(api, kept.projectId, kept.drawingId);
    await this.save({ ...fresh, openedAt: kept.openedAt });
  }

  private async save(kept: KeptDrawing): Promise<void> {
    await this.deps.store.write(metaKey(kept.drawingId), JSON.stringify(kept));
  }
}
