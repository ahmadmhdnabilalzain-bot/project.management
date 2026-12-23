import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../../api/errors';
import { memoryBackend } from './backend';
import {
  draftKey,
  MAX_DRAFTS,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  Outbox,
  OutboxFullError,
  STALE_AFTER_MS,
} from './outbox';

interface Content {
  readonly title: string;
}

let mine: CryptoKey;
let theirs: CryptoKey;

beforeAll(async () => {
  mine = await draftKey(btoa('a'.repeat(32)));
  theirs = await draftKey(btoa('b'.repeat(32)));
});

const refusal = (status: number | undefined, code: string) =>
  new ApiError({
    code,
    message: 'x',
    operation: 'raiseBlocker',
    ...(status === undefined ? {} : { status }),
  });

const outboxOf = (backend = memoryBackend(), owner = 'me', key = mine, now = () => 1_000) =>
  new Outbox<Content>(backend, { owner, key }, now);

describe('the drafts kept on a device', () => {
  it('are kept sealed, so that the device holds none of their words', async () => {
    const backend = memoryBackend();
    await outboxOf(backend).save('d1', 'p1', { title: 'Slab not cast' }, 'waiting');

    const [kept] = await backend.all();
    expect(new TextDecoder().decode(kept?.sealed)).not.toContain('Slab');
    expect(await outboxOf(backend).list()).toMatchObject([
      { clientId: 'd1', state: 'waiting', content: { title: 'Slab not cast' } },
    ]);
  });

  it('of one person are neither listed nor sent nor readable for another', async () => {
    const backend = memoryBackend();
    await outboxOf(backend).save('d1', 'p1', { title: 'Mine' }, 'waiting');
    const other = outboxOf(backend, 'them', theirs);
    const offered: unknown[] = [];

    expect(await other.list()).toEqual([]);
    await other.send((draft) => {
      offered.push(draft);
      return Promise.resolve();
    });
    expect(offered).toEqual([]);
    // Even under the same name, the other key opens nothing.
    expect(await outboxOf(backend, 'me', theirs).list()).toMatchObject([{ content: null }]);
  });

  it('are removed once the server has them, and only the finished ones are sent', async () => {
    const outbox = outboxOf();
    await outbox.save('typing', 'p1', { title: 'Half' }, 'writing');
    await outbox.save('ready', 'p1', { title: 'Whole' }, 'waiting');
    const sent: string[] = [];

    await outbox.send((draft) => {
      sent.push(draft.clientId);
      return Promise.resolve();
    });

    expect(sent).toEqual(['ready']);
    expect((await outbox.list()).map((draft) => draft.clientId)).toEqual(['typing']);
  });

  it.each([
    ['no signal', undefined],
    ['the session ran out', 401],
    ['too many requests', 429],
    ['the server is failing', 503],
  ])('wait when %s', async (_name, status) => {
    const outbox = outboxOf();
    await outbox.save('d1', 'p1', { title: 'T' }, 'waiting');

    await outbox.send(() => Promise.reject(refusal(status, 'ANY')));

    expect(await outbox.list()).toMatchObject([{ state: 'waiting', problemCode: null }]);
  });

  it('are kept with the reason when the server refuses them, and not offered again', async () => {
    const outbox = outboxOf();
    await outbox.save('d1', 'p1', { title: 'T' }, 'waiting');
    let offers = 0;
    const send = () => {
      offers += 1;
      return Promise.reject(refusal(422, 'BLOCKER_HOLDER_UNRESOLVED'));
    };

    await outbox.send(send);
    await outbox.send(send);

    expect(offers).toBe(1);
    expect(await outbox.list()).toMatchObject([
      { state: 'refused', problemCode: 'BLOCKER_HOLDER_UNRESOLVED', content: { title: 'T' } },
    ]);
  });

  it('are offered one time when two sends run together', async () => {
    const outbox = outboxOf();
    await outbox.save('d1', 'p1', { title: 'T' }, 'waiting');
    let offers = 0;
    const send = async () => {
      offers += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
    };

    await Promise.all([outbox.send(send), outbox.send(send)]);

    expect(offers).toBe(1);
  });

  it('have a limit in number, which changing a kept one does not meet', async () => {
    const outbox = outboxOf();
    for (let i = 0; i < MAX_DRAFTS; i += 1) {
      await outbox.save(`d${String(i)}`, 'p1', { title: 'T' }, 'waiting');
    }

    await expect(outbox.save('one-more', 'p1', { title: 'T' }, 'writing')).rejects.toBeInstanceOf(
      OutboxFullError,
    );
    await outbox.save('d0', 'p1', { title: 'Changed' }, 'writing');
  });

  it('of somebody else are removed after two weeks, and not before', async () => {
    const backend = memoryBackend();
    await outboxOf(backend, 'them', theirs, () => 0).save('old', 'p1', { title: 'T' }, 'waiting');
    await outboxOf(backend, 'them', theirs, () => STALE_AFTER_MS).save(
      'recent',
      'p1',
      { title: 'T' },
      'waiting',
    );

    await outboxOf(backend, 'me', mine, () => STALE_AFTER_MS + 1).prune();

    expect((await backend.all()).map((kept) => kept.clientId)).toEqual(['recent']);
  });
});

describe('the photos of a draft', () => {
  const jpeg = (size: number) => ({
    type: 'image/jpeg',
    bytes: new Uint8Array(size).fill(7).buffer,
  });

  async function withDraft(backend = memoryBackend()) {
    const outbox = outboxOf(backend);
    await outbox.save('d1', 'p1', { title: 'T' }, 'waiting');
    return { backend, outbox };
  }

  it('are kept sealed with their draft, and go with it', async () => {
    const { backend, outbox } = await withDraft();
    await outbox.addPhoto('d1', 'p1', 'one', jpeg(64));

    expect((await backend.all()).map((kept) => new Uint8Array(kept.sealed))).not.toContainEqual(
      new Uint8Array(64).fill(7),
    );
    const [photo] = await outbox.photosOf('d1');
    expect(photo).toMatchObject({ photoId: 'one', type: 'image/jpeg' });
    expect(new Uint8Array(photo?.bytes ?? new ArrayBuffer(0))).toEqual(new Uint8Array(64).fill(7));
    expect(await outbox.list()).toHaveLength(1);

    await outbox.remove('d1');
    expect(await backend.all()).toEqual([]);
  });

  it('are offered with the draft; one that arrived is not offered again', async () => {
    const { outbox } = await withDraft();
    await outbox.addPhoto('d1', 'p1', 'one', jpeg(8));
    await outbox.addPhoto('d1', 'p1', 'two', jpeg(8));
    const offered: string[][] = [];
    let isCut = true;
    const send = async (draft: {
      photos: readonly { photoId: string }[];
      photoSent: (id: string) => Promise<void>;
    }) => {
      offered.push(draft.photos.map((photo) => photo.photoId).sort());
      await draft.photoSent('one');
      if (isCut) throw new TypeError('the signal went');
    };

    await outbox.send(send);
    isCut = false;
    await outbox.send(send);

    expect(offered).toEqual([['one', 'two'], ['two']]);
    expect(await outbox.list()).toEqual([]);
  });

  it('have a limit in number and in size, each said on its own', async () => {
    const { outbox } = await withDraft();
    await expect(
      outbox.addPhoto('d1', 'p1', 'big', jpeg(MAX_PHOTO_BYTES + 1)),
    ).rejects.toMatchObject({ limit: 'photoSize' });
    for (let i = 0; i < MAX_PHOTOS; i += 1) {
      await outbox.addPhoto('d1', 'p1', `p${String(i)}`, jpeg(1));
    }
    await expect(outbox.addPhoto('d1', 'p1', 'more', jpeg(1))).rejects.toMatchObject({
      limit: 'photoCount',
    });
  });
});
