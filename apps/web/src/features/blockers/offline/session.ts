/**
 * The one outbox of the signed-in person in this tab: its key, held in memory only, and how a
 * blocker draft reaches the server (docs/design/offline-drafts.md).
 */
import { draftKeyRoute, raiseBlockerRoute, type RaiseBlockerRequest } from '@pm/contracts';
import type { ApiClient } from '../../../api/client';
import { ApiError, API_CLIENT_ERROR } from '../../../api/errors';
import { holdUnsent } from '../../../api/unsent-work';
import { indexedDbBackend, memoryBackend, type DraftBackend } from './backend';
import { draftKey, Outbox } from './outbox';

export interface BlockerDraft {
  readonly title: string;
  readonly reasonCategory: RaiseBlockerRequest['reasonCategory'] | '';
  readonly impactLevel: RaiseBlockerRequest['impactLevel'] | '';
  readonly neededBy: string;
  readonly wbsNodeId: string;
  /** Empty: the responsibility matrix names the company. */
  readonly blockingOrgId: string;
  readonly description: string;
  readonly blockedOrgId: string;
}

let backend: DraftBackend | undefined;
export function draftBackend(): DraftBackend {
  // A browser without IndexedDB keeps drafts only while the page lives.
  backend ??= typeof indexedDB === 'undefined' ? memoryBackend() : indexedDbBackend();
  return backend;
}

let current: Promise<Outbox<BlockerDraft>> | undefined;
holdUnsent({
  send: () => Promise.resolve(),
  // Another person, another company or a sign-out: the key goes with them.
  drop: () => {
    current = undefined;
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

const ARABIC = /[\u0600-\u06FF]/;

export function raiseBody(clientId: string, draft: BlockerDraft): RaiseBlockerRequest {
  const lang = ARABIC.test(draft.title) ? 'ar' : 'en';
  return {
    clientId,
    blockedOrgId: draft.blockedOrgId,
    ...(draft.blockingOrgId === '' ? {} : { blockingOrgId: draft.blockingOrgId }),
    reasonCategory: draft.reasonCategory || 'other',
    ...(lang === 'ar' ? { titleAr: draft.title } : { titleEn: draft.title }),
    ...(draft.description.trim() === '' ? {} : { description: draft.description }),
    lang,
    wbsNodeId: draft.wbsNodeId,
    neededBy: draft.neededBy,
    impactLevel: draft.impactLevel || 'medium',
    source: { kind: 'manual' },
  };
}

/** A declared refusal comes back as an answer; the outbox needs it as a failure. */
function refusal(operation: string, answer: { status: number; data: unknown }): ApiError {
  const { code } = (answer.data ?? {}) as { code?: string };
  return new ApiError({
    code: code ?? API_CLIENT_ERROR.unexpectedStatus,
    message: `${operation} answered ${String(answer.status)}`,
    operation,
    status: answer.status,
  });
}

/** Sends every finished draft. The draft's id is the blocker's `clientId`, so it is made once. */
export async function sendDrafts(client: ApiClient): Promise<void> {
  const outbox = await openOutbox(client);
  await outbox.send(async ({ clientId, projectId, content }) => {
    const answer = await client.call(raiseBlockerRoute, {
      params: { projectId },
      body: raiseBody(clientId, content),
    });
    if (answer.status !== 200 && answer.status !== 201) {
      throw refusal(raiseBlockerRoute.operationId, answer);
    }
  });
  draftsChanged();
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
