/**
 * The one outbox of the signed-in person in this tab: its key, held in memory only, and how a
 * blocker draft reaches the server (docs/design/offline-drafts.md).
 */
import {
  draftKeyRoute,
  PROBLEM_CODES,
  raiseBlockerRoute,
  type RaiseBlockerRequest,
} from '@pm/contracts';
import type { ApiClient } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { holdUnsent } from '../../../api/unsent-work';
import { indexedDbBackend, memoryBackend, type DraftBackend } from './backend';
import { raiseBody as formBody, type Values } from '../form-model';
import { uploadPhotos } from '../upload-photos';
import { draftKey, isWriterChanged, Outbox, WriterChangedError } from './outbox';
import { refusal } from './refusal';

/** What the form holds, and the company its writer acted for on the project. */
export type BlockerDraft = Values & { readonly writerOrgId: string };

let backend: DraftBackend | undefined;
export function draftBackend(): DraftBackend {
  // A browser without IndexedDB keeps drafts only while the page lives.
  backend ??= typeof indexedDB === 'undefined' ? memoryBackend() : indexedDbBackend();
  return backend;
}

let current: Promise<Outbox<BlockerDraft>> | undefined;

/** A draft that reached the server while this page was open, and the blocker it became. */
export interface SentDraft {
  readonly projectId: string;
  readonly blockerId: string;
  readonly title: string;
}

/** In memory only, like the key: a draft leaves the device when it is sent, and this says so. */
let sentSoFar: readonly SentDraft[] = [];
/** Counts who has been here: a send that began before a change says nothing after it. */
let session = 0;
export const sentDrafts = (): readonly SentDraft[] => sentSoFar;
/** The person is looking at this one: there is nothing left to tell them. */
export const seenSent = (blockerId: string): void => {
  sentSoFar = sentSoFar.filter((one) => one.blockerId !== blockerId);
  draftsChanged();
};
holdUnsent({
  send: () => Promise.resolve(),
  // Another person, another company or a sign-out: the key goes with them.
  drop: () => {
    session += 1;
    current = undefined;
    sentSoFar = [];
  },
});

async function open(client: ApiClient): Promise<Outbox<BlockerDraft>> {
  const answer = await client.call(draftKeyRoute);
  if (answer.status !== 200) throw refusal(draftKeyRoute.operationId, answer);
  const outbox = new Outbox<BlockerDraft>(draftBackend(), {
    owner: answer.data.owner,
    key: await draftKey(answer.data.key),
  });
  await outbox.prune();
  return outbox;
}

export function openOutbox(client: ApiClient): Promise<Outbox<BlockerDraft>> {
  current ??= open(client).catch((error: unknown) => {
    current = undefined;
    throw error;
  });
  return current;
}

const listeners = new Set<() => void>();
/** Told when what is kept has changed. */
export function onDraftsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const draftsChanged = (): void => {
  listeners.forEach((listener) => {
    listener();
  });
};

export const raiseBody = (clientId: string, draft: BlockerDraft): RaiseBlockerRequest => ({
  ...formBody(draft),
  clientId,
});

/**
 * Asked before each draft: a tab keeps the key it opened with, and the session may have passed to
 * somebody else since. The server refuses on its own side too (`X-PM-Acting-As`).
 */
async function confirmWriter(client: ApiClient, owner: string): Promise<void> {
  const answer = await client.call(draftKeyRoute).catch((error: unknown) => {
    // No company chosen, or no more access: nobody to send as.
    const gone = error instanceof ApiError && (error.status === 403 || error.status === 404);
    throw gone ? new WriterChangedError() : error;
  });
  if (answer.status !== 200 || answer.data.owner !== owner) throw new WriterChangedError();
}

/** The blocker was raised, and the record takes no more photos from its raiser. */
export const PHOTOS_CLOSED = 'PHOTOS_CLOSED';
const CLOSED: readonly string[] = [
  PROBLEM_CODES.notFound,
  PROBLEM_CODES.referenceInvalid,
  PROBLEM_CODES.attachmentRecordClosed,
];

function afterRaise(error: unknown): never {
  if (!(error instanceof ApiError) || !CLOSED.includes(error.code)) throw error;
  const { operation, status } = error;
  throw new ApiError({
    code: PHOTOS_CLOSED,
    message: 'The raised blocker takes no more photos.',
    operation,
    ...(status === undefined ? {} : { status }),
  });
}

/**
 * Sends every finished draft. The draft's id is the blocker's `clientId`, so it is made once.
 * Answers which blocker each draft that reached the server became.
 */
export async function sendDrafts(client: ApiClient): Promise<ReadonlyMap<string, string>> {
  const made = new Map<string, string>();
  const startedIn = session;
  const outbox = await openOutbox(client);
  const writer = { hasChanged: false };
  await outbox.send(async ({ clientId, projectId, content, photos, photoSent }) => {
    try {
      await confirmWriter(client, outbox.owner);
      const actingAs = `${outbox.owner.split(':')[0] ?? ''}:${content.writerOrgId}`;
      const answer = await client.call(raiseBlockerRoute, {
        params: { projectId },
        body: raiseBody(clientId, content),
        actingAs,
      });
      if (answer.status !== 200 && answer.status !== 201) {
        throw refusal(raiseBlockerRoute.operationId, answer);
      }
      const at = { projectId, blockerId: answer.data.blockerId, actingAs };
      await uploadPhotos(client, at, photos, photoSent).catch(afterRaise);
      made.set(clientId, answer.data.blockerId);
      const title = content.titleEn || content.titleAr;
      if (session === startedIn) {
        sentSoFar = [...sentSoFar, { projectId, blockerId: answer.data.blockerId, title }];
      }
    } catch (error) {
      writer.hasChanged ||= isWriterChanged(error);
      throw error;
    }
  });
  // The key held is not the key of whoever is here now.
  if (writer.hasChanged) current = undefined;
  draftsChanged();
  return made;
}

export interface LeftOnDevice {
  readonly count: number;
  readonly remove: () => Promise<void>;
}

/**
 * For signing out: sends what it can, then says how many drafts of this person only this device
 * has. Nothing is removed until `remove` is called.
 */
export async function leftOnDevice(client: ApiClient): Promise<LeftOnDevice> {
  if ((await draftBackend().all()).length === 0) {
    return { count: 0, remove: () => Promise.resolve() };
  }
  await sendDrafts(client);
  const outbox = await openOutbox(client);
  const left = await outbox.list();
  return {
    count: left.length,
    remove: async () => {
      for (const draft of left) await outbox.remove(draft.clientId);
    },
  };
}
