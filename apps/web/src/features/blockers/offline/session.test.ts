import { PROBLEM_CODES } from '@pm/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient, CallOptions } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { dropUnsent, forgetUnsent } from '../../../api/unsent-work';
import { emptyValues } from '../form-model';
import {
  draftBackend,
  openOutbox,
  PHOTOS_CLOSED,
  sendDrafts,
  sentDrafts,
  type BlockerDraft,
} from './session';

const ORG = 'a0000000-0000-4000-8000-000000000001';
const PLACE = 'b0000000-0000-4000-8000-000000000001';
const DRAFT: BlockerDraft = {
  ...emptyValues(ORG),
  writerOrgId: ORG,
  titleEn: 'Slab not cast',
  reasonCategory: 'preceding_work',
  impactLevel: 'high',
  neededBy: '2026-12-30',
  locationId: PLACE,
  blockingOrgId: 'a0000000-0000-4000-8000-000000000002',
};

interface Sent {
  readonly operation: string;
  readonly options: CallOptions;
}

/** A server whose session the test can hand to somebody else. */
function server(raise: () => void = () => undefined) {
  const state = { owner: `writer:${ORG}` };
  const sent: Sent[] = [];
  const client = {
    call: (route: { operationId: string }, options: CallOptions = {}) => {
      sent.push({ operation: route.operationId, options });
      if (route.operationId === 'getDraftKey') {
        return Promise.resolve({
          status: 200,
          data: { owner: state.owner, key: btoa('k'.repeat(32)) },
        });
      }
      raise();
      return Promise.resolve({
        status: 201,
        data: { blockerId: 'c1', ref: 'BLK-1', created: true },
      });
    },
  } as unknown as ApiClient;
  const raises = () => sent.filter((each) => each.operation === 'raiseBlocker');
  return { client, state, sent, raises };
}

async function keep(client: ApiClient, ...ids: string[]) {
  const outbox = await openOutbox(client);
  for (const id of ids) await outbox.save(id, 'p1', DRAFT, 'waiting');
  return outbox;
}

afterEach(async () => {
  forgetUnsent();
  for (const kept of await draftBackend().all()) await draftBackend().delete(kept.clientId);
});

describe('a draft and the person it is sent as', () => {
  it('forgets what was sent when the person changes, titles and all', async () => {
    const { client } = server();
    await keep(client, 'd1');
    await sendDrafts(client);
    expect(sentDrafts()).toContainEqual({ projectId: 'p1', blockerId: 'c1', title: DRAFT.titleEn });

    dropUnsent();

    expect(sentDrafts()).toEqual([]);
  });

  it('says nothing of a send that ends after the person or company has changed', async () => {
    const { client } = server(() => {
      dropUnsent();
    });
    await keep(client, 'd1');

    await sendDrafts(client);

    expect(sentDrafts()).toEqual([]);
  });

  it('names its writer on the request, and goes to the place without an activity', async () => {
    const { client, raises } = server();
    await keep(client, 'd1');

    await sendDrafts(client);

    expect(raises()).toHaveLength(1);
    expect(raises()[0]?.options.actingAs).toBe(`writer:${ORG}`);
    expect(raises()[0]?.options.body).toMatchObject({ locationId: PLACE, clientId: 'd1' });
    expect(raises()[0]?.options.body).not.toHaveProperty('wbsNodeId');
  });

  it('is not offered once somebody else is signed in, though the tab opened it before', async () => {
    const { client, state, raises } = server();
    const outbox = await keep(client, 'd1');
    state.owner = `other:${ORG}`;

    await sendDrafts(client);

    expect(raises()).toEqual([]);
    expect(await outbox.list()).toMatchObject([{ clientId: 'd1', state: 'waiting' }]);
  });

  it('stops a send that runs when the session changes between two drafts', async () => {
    const changes: (() => void)[] = [];
    const { client, state, raises } = server(() => changes.shift()?.());
    const outbox = await keep(client, 'd1', 'd2');
    changes.push(() => {
      state.owner = `other:${ORG}`;
    });

    await sendDrafts(client);

    expect(raises()).toHaveLength(1);
    expect(await outbox.list()).toMatchObject([{ clientId: 'd2', state: 'waiting' }]);
  });

  it('stays waiting when the server says the session is somebody else’s', async () => {
    const { client, raises } = server(() => {
      throw new ApiError({
        code: PROBLEM_CODES.actingAsChanged,
        message: 'x',
        operation: 'raiseBlocker',
        status: 409,
      });
    });
    const outbox = await keep(client, 'd1', 'd2');

    await sendDrafts(client);

    expect(raises()).toHaveLength(1);
    expect((await outbox.list()).map((draft) => draft.state)).toEqual(['waiting', 'waiting']);
  });

  it('says the blocker was raised when only its photos are no longer taken', async () => {
    const { client } = server();
    const call = client.call.bind(client);
    client.call = (route, options) =>
      route.operationId === 'listAttachments'
        ? Promise.reject(
            new ApiError({ code: 'NOT_FOUND', message: 'x', operation: 'list', status: 404 }),
          )
        : call(route, options);
    const outbox = await keep(client, 'd1');
    await outbox.addPhoto('d1', 'p1', 'ph1', { type: 'image/jpeg', bytes: new ArrayBuffer(3) });

    await sendDrafts(client);

    expect(await outbox.list()).toMatchObject([{ state: 'refused', problemCode: PHOTOS_CLOSED }]);
  });
});
