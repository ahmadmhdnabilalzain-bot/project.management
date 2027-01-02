/**
 * One person's unsealed marks on one file: what is on the screen, what can be undone, and whether
 * the server has it. Nothing drawn is let go of until the server has it or the person says so: a
 * copy stays in the tab's session storage, so that a lost session does not lose it either.
 */
import { markupDocumentSchema, type MarkupAnnotation, type MarkupDocument } from '@pm/contracts';
import { ApiError } from '../../../api/errors';
import { keepCopy, readCopy } from './draft-copy';
import { missingFrom, same, stateOf, toDocument } from './draft-marks';

export type SaveState =
  | 'saved'
  | 'unsaved'
  | 'saving'
  /** The request did not get through; it is tried again. */
  | 'offline'
  | 'signedOut'
  /** Someone, perhaps the same person elsewhere, saved other marks in the meantime. */
  | 'conflict'
  /** The server will not take these marks, such as for an amount in a text. */
  | 'refused'
  /** The step is no longer the caller's: nothing can be saved. */
  | 'closed';

export interface Saved {
  readonly rowVersion: number;
  readonly annotations: readonly MarkupAnnotation[];
  /**
   * Which layer these are, where a file's layer can be replaced by a new one (notes on a drawing:
   * sharing or deleting one starts another, at version 1 again). Absent where there is only one.
   */
  readonly layerId?: string | null;
}

export interface DraftSnapshot {
  readonly annotations: readonly MarkupAnnotation[];
  readonly state: SaveState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Why the server refused, in its own words or the problem code. */
  readonly refusal: ApiError | undefined;
}

export interface DraftOptions {
  readonly server: Saved;
  /**
   * Replaces the draft on the server; refuses when `rowVersion` is not the current one. `layerId`
   * is the layer these marks were read from, where the server names one.
   */
  readonly write: (
    document: MarkupDocument,
    rowVersion: number,
    layerId?: string | null,
  ) => Promise<Saved>;
  /** The draft as the server has it now. */
  readonly read: () => Promise<Saved>;
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Names the copy kept in the tab: the person, their company and the file. */
  readonly key: string;
}

/** A pause in drawing, after which the marks are sent. */
export const SAVE_PAUSE_MS = 800;
export const RETRY_MS = [2_000, 5_000, 15_000, 30_000] as const;
const HISTORY = 100;

export class DraftStore {
  private annotations: readonly MarkupAnnotation[];
  private past: (readonly MarkupAnnotation[])[] = [];
  private future: (readonly MarkupAnnotation[])[] = [];
  private rowVersion: number;
  private layerId: string | null | undefined;
  /** What the server holds, as far as this tab knows. */
  private stored: readonly MarkupAnnotation[];
  private state: SaveState = 'saved';
  private refusal: ApiError | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | undefined;
  private failures = 0;
  private isDisposed = false;
  private holds = 0;
  private readonly listeners = new Set<() => void>();
  private readonly warn = (event: Event) => {
    event.preventDefault();
  };
  private snapshot: DraftSnapshot | undefined;

  constructor(private readonly options: DraftOptions) {
    this.rowVersion = options.server.rowVersion;
    this.layerId = options.server.layerId;
    this.stored = options.server.annotations;
    this.annotations = this.stored;
    this.restore();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DraftSnapshot => {
    this.snapshot ??= {
      annotations: this.annotations,
      state: this.state,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      refusal: this.refusal,
    };
    return this.snapshot;
  };

  /** The layer whose marks are on the screen. */
  layer(): string | null | undefined {
    return this.layerId;
  }

  /** The version of what the server holds, as far as this tab knows. */
  version(): number {
    return this.rowVersion;
  }

  /** Takes what the server has now, when that is newer and nothing here is unsent. */
  adopt(server: Saved): void {
    if (this.sending || this.state === 'closed') return;
    // Another layer has taken this one's place, whatever its version.
    const isReplaced = server.layerId !== this.layerId;
    if (this.isDirty()) {
      // Marks not yet sent belong to the layer that is gone: the person chooses.
      if (isReplaced && this.state !== 'conflict') {
        clearTimeout(this.timer);
        this.set('conflict');
      }
      return;
    }
    if (!isReplaced && server.rowVersion <= this.rowVersion) return;
    this.layerId = server.layerId;
    this.rowVersion = server.rowVersion;
    this.stored = server.annotations;
    this.annotations = server.annotations;
    this.past = [];
    this.future = [];
    this.set('saved');
  }

  /** The step is no longer the caller's: what is here stays on the screen and is not sent. */
  close(): void {
    if (this.state === 'closed') return;
    clearTimeout(this.timer);
    this.set('closed');
  }

  /** Whether the server does not have what is on the screen. */
  isDirty(): boolean {
    return !same(this.annotations, this.stored);
  }

  /**
   * Takes no change until released: for while these marks are on their way to become something
   * else, when a new mark would belong to neither.
   */
  hold(): () => void {
    this.holds += 1;
    return () => {
      this.holds -= 1;
    };
  }

  /** Puts a change on the screen. False when it cannot: the layer is full, held or closed. */
  change(next: readonly MarkupAnnotation[]): boolean {
    if (this.state === 'closed' || this.holds > 0) return false;
    if (!markupDocumentSchema.safeParse(toDocument(next)).success) return false;
    this.past = [...this.past.slice(-HISTORY + 1), this.annotations];
    this.future = [];
    this.show(next);
    return true;
  }

  undo(): void {
    const previous = this.past.at(-1);
    if (!previous || this.state === 'closed' || this.holds > 0) return;
    this.past = this.past.slice(0, -1);
    this.future = [this.annotations, ...this.future];
    this.show(previous);
  }

  redo(): void {
    const [next, ...rest] = this.future;
    if (!next || this.state === 'closed' || this.holds > 0) return;
    this.future = rest;
    this.past = [...this.past, this.annotations];
    this.show(next);
  }

  /** Sends what is not sent yet, now. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    // Each caller that waited looks again: another one may have started the next request.
    while (this.sending) await this.sending;
    if (this.isDisposed) return;
    if (this.isDirty() && this.state !== 'conflict' && this.state !== 'closed') await this.send();
  }

  /**
   * After a conflict: the marks saved in the meantime stay, and those of this screen are added.
   * False when the two together are more than a layer may hold.
   */
  async keepBoth(): Promise<boolean> {
    const theirs = await this.theirs();
    if (!theirs) return true;
    const added = missingFrom(theirs.annotations, this.annotations);
    const both = [...theirs.annotations, ...added];
    if (!markupDocumentSchema.safeParse(toDocument(both)).success) return false;
    this.past = [...this.past, this.annotations];
    this.future = [];
    this.annotations = both;
    await this.sendOver(theirs);
    return true;
  }

  /**
   * After a conflict: these marks replace the ones saved in the meantime. `agree` is told how many
   * of those would be deleted, and nothing happens unless it says yes.
   */
  async keepOnlyMine(agree: (lost: number) => boolean): Promise<void> {
    const theirs = await this.theirs();
    if (!theirs) return;
    const lost = missingFrom(this.annotations, theirs.annotations).length;
    if (lost > 0 && !agree(lost)) return;
    await this.sendOver(theirs);
  }

  /** Once the step is gone: what was never sent is let go of. */
  discard(): void {
    this.annotations = this.stored;
    this.past = [];
    this.future = [];
    this.options.storage.removeItem(this.options.key);
    this.set(this.state);
  }

  private async theirs(): Promise<Saved | undefined> {
    try {
      return await this.options.read();
    } catch (error) {
      this.fail(error);
      return undefined;
    }
  }

  private async sendOver(theirs: Saved): Promise<void> {
    this.layerId = theirs.layerId;
    this.rowVersion = theirs.rowVersion;
    this.stored = theirs.annotations;
    this.keep();
    this.set('unsaved');
    await this.flush();
  }

  /** After a conflict: the marks saved in the meantime replace these. Undo brings these back. */
  async takeTheirs(): Promise<void> {
    let theirs: Saved;
    try {
      theirs = await this.options.read();
    } catch (error) {
      this.fail(error);
      return;
    }
    this.past = [...this.past, this.annotations];
    this.future = [];
    this.layerId = theirs.layerId;
    this.rowVersion = theirs.rowVersion;
    this.stored = theirs.annotations;
    this.annotations = theirs.annotations;
    this.options.storage.removeItem(this.options.key);
    this.set('saved');
  }

  /** Ends it for good: an answer still under way changes nothing and nothing more is sent. */
  dispose(): void {
    this.isDisposed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
    window.removeEventListener('beforeunload', this.warn);
  }

  private show(next: readonly MarkupAnnotation[]): void {
    this.annotations = next;
    this.keep();
    // A conflict waits for the person to choose; everything else is tried again.
    if (this.state !== 'conflict') {
      this.set(this.isDirty() ? 'unsaved' : 'saved');
      if (this.isDirty()) this.later(SAVE_PAUSE_MS);
    } else this.set('conflict');
  }

  private later(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, delay);
  }

  private send(): Promise<void> {
    const sent = this.annotations;
    this.set('saving');
    const document = toDocument(sent);
    const request =
      this.layerId === undefined
        ? this.options.write(document, this.rowVersion)
        : this.options.write(document, this.rowVersion, this.layerId);
    this.sending = request.then(
      (saved) => {
        if (this.isDisposed) {
          this.sending = undefined;
          return;
        }
        this.failures = 0;
        this.refusal = undefined;
        this.rowVersion = saved.rowVersion;
        // Only a store that was given a layer follows one: other answers may name theirs too.
        if (this.layerId !== undefined) this.layerId = saved.layerId ?? this.layerId;
        this.stored = sent;
        this.sending = undefined;
        if (this.isDirty()) {
          this.keep();
          this.set('unsaved');
          this.later(SAVE_PAUSE_MS);
        } else {
          this.options.storage.removeItem(this.options.key);
          this.set('saved');
        }
      },
      (error: unknown) => {
        this.sending = undefined;
        if (!this.isDisposed) this.fail(error);
      },
    );
    return this.sending;
  }

  private fail(error: unknown): void {
    const state = stateOf(error);
    if (state === 'refused' && error instanceof ApiError) this.refusal = error;
    this.set(state);
    if (state === 'offline') {
      this.later(RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)] ?? SAVE_PAUSE_MS);
      this.failures += 1;
    }
  }

  private set(state: SaveState): void {
    this.state = state;
    this.snapshot = undefined;
    this.guard();
    this.listeners.forEach((listener) => {
      listener();
    });
  }

  /**
   * The browser asks before closing the page while something is not saved. After a lost session it
   * does not: the app is on its way to sign in, and the copy in the tab brings the marks back.
   */
  private guard(): void {
    const isAtRisk = this.isDirty() && this.state !== 'signedOut';
    window[isAtRisk ? 'addEventListener' : 'removeEventListener']('beforeunload', this.warn);
  }

  private keep(): void {
    const { storage, key } = this.options;
    const { rowVersion, layerId, annotations } = this;
    keepCopy(storage, key, { rowVersion, layerId, annotations });
  }

  /** Marks of an earlier visit of this tab that never reached the server. */
  private restore(): void {
    const kept = readCopy(this.options.storage, this.options.key);
    if (!kept) return;
    if (same(kept.annotations, this.stored)) {
      this.options.storage.removeItem(this.options.key);
      return;
    }
    this.past = [this.annotations];
    this.annotations = kept.annotations;
    // Marked over another layer, or an older state of this one: the person chooses.
    if (kept.rowVersion !== this.rowVersion || kept.layerId !== this.layerId) {
      // The marks stay tied to where they were made until then, so that a later edit keeps that
      // in the copy and another reload asks again instead of saving over the server's.
      this.rowVersion = kept.rowVersion;
      this.layerId = kept.layerId;
      this.state = 'conflict';
    } else {
      this.state = 'unsaved';
      this.later(SAVE_PAUSE_MS);
    }
    this.guard();
  }
}
