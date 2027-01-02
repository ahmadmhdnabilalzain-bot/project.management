import type { MarkupAnnotation } from '@pm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/errors';
import { DraftStore, RETRY_MS, SAVE_PAUSE_MS, type Saved } from './draft-store';

const mark = (x: number): MarkupAnnotation => ({
  page: 1,
  kind: 'rectangle',
  geometry: { rect: [x, 100, 1_000, 1_000] },
});

const refused = (status: number) =>
  new ApiError({ code: 'X', message: 'x', operation: 'putMarkupDraft', status });

const KEY = 'pm.markup:test';
const made: DraftStore[] = [];

function store(server: Saved = { rowVersion: 3, annotations: [] }) {
  let version = server.rowVersion;
  const write = vi.fn(
    (document: { annotations: MarkupAnnotation[] }, rowVersion: number): Promise<Saved> => {
      if (rowVersion !== version) return Promise.reject(refused(409));
      version += 1;
      return Promise.resolve({ rowVersion: version, annotations: document.annotations });
    },
  );
  const read = vi.fn(() => Promise.resolve({ rowVersion: version, annotations: [mark(7)] }));
  const draft = new DraftStore({ server, write, read, storage: sessionStorage, key: KEY });
  made.push(draft);
  return { draft, write, read, bump: () => (version += 1) };
}

const pause = () => vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  made.splice(0).forEach((draft) => {
    draft.dispose();
  });
  vi.useRealTimers();
});

describe('a draft', () => {
  // A submittal's answer to a save names the layer; the store was never asked to follow one.
  it('follows no layer where it was given none, though a save answers with one', async () => {
    const { draft, write } = store();
    write.mockImplementation((document, rowVersion) =>
      Promise.resolve({
        layerId: 'named',
        rowVersion: rowVersion + 1,
        annotations: document.annotations,
      }),
    );
    draft.change([mark(1)]);
    await pause();
    draft.change([mark(1), mark(2)]);
    draft.adopt({ rowVersion: 4, annotations: [mark(1)] });
    await pause();
    expect(draft.getSnapshot()).toMatchObject({ state: 'saved', annotations: [mark(1), mark(2)] });
    expect(draft.layer()).toBeUndefined();
  });

  it('takes up a layer that replaced its own, though the version is not higher', () => {
    const { draft } = store({ layerId: 'one', rowVersion: 1, annotations: [mark(1)] });
    draft.adopt({ layerId: 'two', rowVersion: 1, annotations: [mark(2)] });
    expect(draft.layer()).toBe('two');
    expect(draft.getSnapshot().annotations).toEqual([mark(2)]);
  });

  it('asks the person when its layer was replaced with marks unsent, and sends nothing', async () => {
    const { draft, write } = store({ layerId: 'one', rowVersion: 1, annotations: [] });
    draft.change([mark(1)]);
    draft.adopt({ layerId: 'two', rowVersion: 1, annotations: [mark(2)] });
    await pause();
    expect(draft.getSnapshot()).toMatchObject({ state: 'conflict', annotations: [mark(1)] });
    expect(draft.layer()).toBe('one');
    expect(write).not.toHaveBeenCalled();
  });

  it('is sent once after a pause, with the version that was read', async () => {
    const { draft, write } = store();
    draft.change([mark(1)]);
    draft.change([mark(1), mark(2)]);
    expect(draft.getSnapshot().state).toBe('unsaved');
    expect(write).not.toHaveBeenCalled();
    await pause();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ schema: 1, annotations: [mark(1), mark(2)] }, 3);
    expect(draft.getSnapshot().state).toBe('saved');
    expect(draft.isDirty()).toBe(false);

    draft.change([]);
    await pause();
    expect(write).toHaveBeenLastCalledWith({ schema: 1, annotations: [] }, 4);
  });

  it('undoes and redoes, and saves what that leaves', async () => {
    const { draft, write } = store();
    draft.change([mark(1)]);
    draft.change([mark(1), mark(2)]);
    draft.undo();
    expect(draft.getSnapshot()).toMatchObject({ annotations: [mark(1)], canRedo: true });
    draft.redo();
    expect(draft.getSnapshot().annotations).toEqual([mark(1), mark(2)]);
    draft.undo();
    draft.undo();
    expect(draft.getSnapshot()).toMatchObject({ annotations: [], canUndo: false, state: 'saved' });
    await pause();
    expect(write).not.toHaveBeenCalled();
  });

  it('refuses a mark outside the contract', () => {
    const { draft } = store();
    expect(draft.change([mark(999_999)])).toBe(false);
    expect(draft.getSnapshot().annotations).toEqual([]);
  });

  it('keeps the marks and tries again when the request does not get through', async () => {
    const { draft, write } = store();
    write.mockRejectedValueOnce(new ApiError({ code: 'N', message: 'n', operation: 'p' }));
    draft.change([mark(1)]);
    await pause();
    expect(draft.getSnapshot()).toMatchObject({ state: 'offline', annotations: [mark(1)] });
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(draft.getSnapshot().state).toBe('saved');
  });

  it('keeps them through a lost session, for the next visit of the tab', async () => {
    const first = store();
    first.write.mockRejectedValue(refused(401));
    first.draft.change([mark(1)]);
    await pause();
    expect(first.draft.getSnapshot()).toMatchObject({
      state: 'signedOut',
      annotations: [mark(1)],
    });
    first.draft.dispose();

    const next = store();
    expect(next.draft.getSnapshot()).toMatchObject({ state: 'unsaved', annotations: [mark(1)] });
    await pause();
    expect(next.write).toHaveBeenCalledWith({ schema: 1, annotations: [mark(1)] }, 3);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('asks which to keep when the server moved on, and keeps mine', async () => {
    const { draft, write, bump } = store();
    bump();
    draft.change([mark(1)]);
    await pause();
    expect(draft.getSnapshot()).toMatchObject({ state: 'conflict', annotations: [mark(1)] });
    draft.change([mark(1), mark(2)]);
    await pause();
    expect(write).toHaveBeenCalledTimes(1);
    await draft.keepBoth();
    const both = [mark(7), mark(1), mark(2)];
    expect(write).toHaveBeenLastCalledWith({ schema: 1, annotations: both }, 4);
    expect(draft.getSnapshot()).toMatchObject({ state: 'saved', annotations: both });
  });

  it('counts what only this screen would delete, and deletes it only when agreed', async () => {
    const { draft, write, bump } = store();
    bump();
    draft.change([mark(1)]);
    await pause();
    const agree = vi.fn(() => false);
    await draft.keepOnlyMine(agree);
    expect(agree).toHaveBeenCalledWith(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(draft.getSnapshot()).toMatchObject({ state: 'conflict', annotations: [mark(1)] });
    agree.mockReturnValue(true);
    await draft.keepOnlyMine(agree);
    expect(write).toHaveBeenLastCalledWith({ schema: 1, annotations: [mark(1)] }, 4);
  });

  it('lets go of what was never sent once the step is gone, when told to', async () => {
    const { draft, write } = store({ rowVersion: 3, annotations: [mark(5)] });
    write.mockRejectedValue(refused(404));
    draft.change([mark(5), mark(1)]);
    await pause();
    draft.discard();
    expect(draft.getSnapshot()).toMatchObject({ state: 'closed', annotations: [mark(5)] });
    expect(draft.isDirty()).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('takes the other marks when told to, and undo brings mine back', async () => {
    const { draft, bump } = store();
    bump();
    draft.change([mark(1)]);
    await pause();
    await draft.takeTheirs();
    expect(draft.getSnapshot()).toMatchObject({ state: 'saved', annotations: [mark(7)] });
    draft.undo();
    expect(draft.getSnapshot().annotations).toEqual([mark(1)]);
  });

  it('stops writing once the step is no longer the caller’s', async () => {
    const { draft, write } = store();
    write.mockRejectedValue(refused(404));
    draft.change([mark(1)]);
    await pause();
    expect(draft.getSnapshot()).toMatchObject({ state: 'closed', annotations: [mark(1)] });
    expect(draft.change([])).toBe(false);
  });

  it('says why the server would not take the marks', async () => {
    const { draft, write } = store();
    write.mockRejectedValueOnce(refused(422));
    draft.change([mark(1)]);
    await pause();
    expect(draft.getSnapshot().state).toBe('refused');
    expect(draft.getSnapshot().refusal?.status).toBe(422);
  });

  it('asks before the page is closed only while something is not saved', async () => {
    const closing = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    const { draft } = store();
    expect(closing()).toBe(false);
    draft.change([mark(1)]);
    expect(closing()).toBe(true);
    await pause();
    expect(closing()).toBe(false);
  });

  it('takes newer marks from the server only when nothing here is unsent', () => {
    const { draft } = store();
    draft.adopt({ rowVersion: 2, annotations: [mark(2)] });
    expect(draft.getSnapshot().annotations).toEqual([]);
    draft.adopt({ rowVersion: 4, annotations: [mark(4)] });
    expect(draft.getSnapshot().annotations).toEqual([mark(4)]);
    draft.change([mark(5)]);
    draft.adopt({ rowVersion: 9, annotations: [] });
    expect(draft.getSnapshot().annotations).toEqual([mark(5)]);
    draft.dispose();
  });
});

describe('a draft on a slow network', () => {
  it('sends one request at a time, and never calls its own save a conflict', async () => {
    let version = 1;
    const write = vi.fn(
      (document: { annotations: MarkupAnnotation[] }, rowVersion: number) =>
        new Promise<Saved>((resolve, reject) => {
          setTimeout(() => {
            if (rowVersion !== version) {
              reject(refused(409));
              return;
            }
            version += 1;
            resolve({ rowVersion: version, annotations: document.annotations });
          }, 3_000);
        }),
    );
    const draft = new DraftStore({
      server: { rowVersion: 1, annotations: [] },
      write,
      read: vi.fn(),
      storage: sessionStorage,
      key: KEY,
    });
    made.push(draft);
    const strokes = [mark(1), mark(2), mark(3)];
    for (let count = 1; count <= strokes.length; count += 1) {
      draft.change(strokes.slice(0, count));
      await pause();
    }
    await vi.advanceTimersByTimeAsync(20_000);
    expect(draft.getSnapshot()).toMatchObject({ state: 'saved', annotations: strokes });
    expect(write.mock.calls.map(([, rowVersion]) => rowVersion)).toEqual([1, 2]);
  });

  it('calls a restored copy of an older version a conflict, and sends nothing', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ rowVersion: 2, schema: 1, annotations: [mark(1)] }),
    );
    const { draft, write } = store({ rowVersion: 3, annotations: [mark(9)] });
    expect(draft.getSnapshot()).toMatchObject({ state: 'conflict', annotations: [mark(1)] });
    await pause();
    expect(write).not.toHaveBeenCalled();
  });

  it('does nothing more once it is disposed', async () => {
    const { draft, write } = store();
    write.mockRejectedValue(new ApiError({ code: 'N', message: 'n', operation: 'p' }));
    draft.change([mark(1)]);
    await pause();
    draft.dispose();
    sessionStorage.clear();
    await draft.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe('a draft that is on its way to become something else', () => {
  it('takes no change, undo or redo until every hold is released', async () => {
    const { draft, write } = store();
    draft.change([mark(1)]);
    draft.change([mark(1), mark(2)]);
    draft.undo();
    const first = draft.hold();
    const second = draft.hold();

    expect(draft.change([mark(3)])).toBe(false);
    draft.undo();
    draft.redo();
    first();
    expect(draft.change([mark(3)])).toBe(false);
    expect(draft.getSnapshot().annotations).toEqual([mark(1)]);
    // What was drawn before the hold is still sent.
    await pause();
    expect(write).toHaveBeenCalledTimes(1);
    second();
    expect(draft.change([mark(3)])).toBe(true);
  });
});

describe('a copy kept in the tab', () => {
  it('is a conflict where it was drawn over another layer of the same version', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ rowVersion: 1, layerId: 'gone', schema: 1, annotations: [mark(1)] }),
    );

    const { draft, write } = store({ layerId: 'new', rowVersion: 1, annotations: [] });
    await pause();

    expect(draft.getSnapshot()).toMatchObject({ state: 'conflict', annotations: [mark(1)] });
    expect(write).not.toHaveBeenCalled();
  });

  it('stays a conflict over edits and reloads, and saves nothing until the person chooses', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ rowVersion: 1, layerId: 'gone', schema: 1, annotations: [mark(1)] }),
    );
    const server = { layerId: 'new', rowVersion: 1, annotations: [] };

    const first = store(server);
    first.draft.change([mark(1), mark(2)]);
    await pause();
    first.draft.dispose();
    const second = store(server);
    await pause();

    expect(second.draft.getSnapshot()).toMatchObject({
      state: 'conflict',
      annotations: [mark(1), mark(2)],
    });
    expect(first.write).not.toHaveBeenCalled();
    expect(second.write).not.toHaveBeenCalled();
  });

  it('is thrown away when it does not say which version it was drawn over', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ schema: 1, annotations: [mark(1)] }));

    const { draft } = store();

    expect(draft.getSnapshot()).toMatchObject({ state: 'saved', annotations: [] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
