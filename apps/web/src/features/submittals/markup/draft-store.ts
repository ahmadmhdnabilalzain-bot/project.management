/**
 * One person's unsealed marks on one file: what is on the screen, what can be undone, and whether
 * the server has it. Nothing drawn is let go of until the server has it or the person says so: a
 * copy stays in the tab's session storage, so that a lost session does not lose it either.
 */
import { markupDocumentSchema, type MarkupAnnotation, type MarkupDocument } from '@pm/contracts';
import { ApiError } from '../../../api/errors';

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
  /** Replaces the draft on the server; refuses when `rowVersion` is not the current one. */
  readonly write: (document: MarkupDocument, rowVersion: number) => Promise<Saved>;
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

const toDocument = (annotations: readonly MarkupAnnotation[]): MarkupDocument => ({
  schema: 1,
  annotations: [...annotations],
});

const same = (a: readonly MarkupAnnotation[], b: readonly MarkupAnnotation[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The marks of `some` that `all` does not hold. */
function missingFrom(all: readonly MarkupAnnotation[], some: readonly MarkupAnnotation[]) {
  const held = new Set(all.map((mark) => JSON.stringify(mark)));
  return some.filter((mark) => !held.has(JSON.stringify(mark)));
}

function stateOf(error: unknown): SaveState {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 401) return 'signedOut';
  if (status === 409 || status === 412 || status === 428) return 'conflict';
  if (status === 400 || status === 422) return 'refused';
  if (status === 403 || status === 404) return 'closed';
  return 'offline';
}

export class DraftStore {
  private annotations: readonly MarkupAnnotation[];
  private past: (readonly MarkupAnnotation[])[] = [];
  private future: (readonly MarkupAnnotation[])[] = [];
  private rowVersion: number;
  /** What the server holds, as far as this tab knows. */
  private stored: readonly MarkupAnnotation[];
  private state: SaveState = 'saved';
  private refusal: ApiError | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | undefined;
  private failures = 0;
  private isDisposed = false;
  private readonly listeners = new Set<() => void>();
  private readonly warn = (event: Event) => {
    event.preventDefault();
  };
  private snapshot: DraftSnapshot | undefined;

  constructor(private readonly options: DraftOptions) {
    this.rowVersion = options.server.rowVersion;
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

  /** The version of what the server holds, as far as this tab knows. */
  version(): number {
    return this.rowVersion;
  }

  /** Takes what the server has now, when that is newer and nothing here is unsent. */
  adopt(server: Saved): void {
    if (this.isDirty() || this.sending || server.rowVersion <= this.rowVersion) return;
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

  /** Puts a change on the screen. False when the layer would hold more than one may. */
  change(next: readonly MarkupAnnotation[]): boolean {
    if (this.state === 'closed') return false;
    if (!markupDocumentSchema.safeParse(toDocument(next)).success) return false;
    this.past = [...this.past.slice(-HISTORY + 1), this.annotations];
    this.future = [];
    this.show(next);
    return true;
  }

  undo(): void {
    const previous = this.past.at(-1);
    if (!previous || this.state === 'closed') return;
    this.past = this.past.slice(0, -1);
    this.future = [this.annotations, ...this.future];
    this.show(previous);
  }

  redo(): void {
    const [next, ...rest] = this.future;
    if (!next || this.state === 'closed') return;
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
    this.sending = this.options.write(toDocument(sent), this.rowVersion).then(
      (saved) => {
        if (this.isDisposed) {
          this.sending = undefined;
          return;
        }
        this.failures = 0;
        this.refusal = undefined;
        this.rowVersion = saved.rowVersion;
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
    try {
      this.options.storage.setItem(
        this.options.key,
        JSON.stringify({ rowVersion: this.rowVersion, ...toDocument(this.annotations) }),
      );
    } catch {
      // A full or closed storage loses only the copy for a lost session; the marks are on screen.
    }
  }

  /** Marks of an earlier visit of this tab that never reached the server. */
  private restore(): void {
    const kept = this.options.storage.getItem(this.options.key);
    if (kept === null) return;
    let rowVersion: unknown;
    let document: unknown;
    try {
      const { rowVersion: version, ...rest } = JSON.parse(kept) as { rowVersion?: unknown };
      rowVersion = version;
      document = rest;
    } catch {
      document = undefined;
    }
    const parsed = markupDocumentSchema.safeParse(document);
    if (!parsed.success || same(parsed.data.annotations, this.stored)) {
      this.options.storage.removeItem(this.options.key);
      return;
    }
    this.past = [this.annotations];
    this.annotations = parsed.data.annotations;
    if (rowVersion !== this.rowVersion) {
      this.state = 'conflict';
    } else {
      this.state = 'unsaved';
      this.later(SAVE_PAUSE_MS);
    }
    this.guard();
  }
}
