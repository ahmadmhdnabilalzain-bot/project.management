import { forgetProject, forgetProjectOfOthers } from './last-project';
import { hasFormDrafts, removeFormDrafts } from '../features/forms/draft-storage';
import { DRAFT_PREFIX, removeAllDrafts } from '../features/submittals/signing/draft-storage';

/**
 * Work that one person has begun on this computer and the server does not have yet. A feature that
 * holds some keeps it under `UNSENT_PREFIX` in the tab's storage and says how to send and end it,
 * so that signing out can see to it without knowing the feature: on a shared computer nothing of
 * one person may stay behind, or be sent under the next person's session.
 */
export const UNSENT_PREFIX = 'pm.markup';

export interface UnsentWork {
  /** Sends what it can. */
  readonly send: () => Promise<unknown>;
  /** Ends it: nothing more is sent. */
  readonly drop: () => void;
}

const held = new Set<UnsentWork>();

export function holdUnsent(work: UnsentWork): void {
  held.add(work);
}

const keptKeys = (storage: Storage): string[] =>
  Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '').filter((key) =>
    key.startsWith(UNSENT_PREFIX),
  );

/** Sends everything. False when something is left that only this computer has. */
export async function sendUnsent(): Promise<boolean> {
  await Promise.all([...held].map((work) => work.send()));
  const storage = window.sessionStorage;
  // A form's answers are saved only on the person's word, so they are only counted here.
  return keptKeys(storage).length === 0 && !hasFormDrafts(storage);
}

/** Stops every store and timer of the person whose data is being dropped. */
export function dropUnsent(): void {
  held.forEach((work) => {
    work.drop();
  });
}

/** Forgets what this tab holds of the person who has signed out. */
function forgetHere(): void {
  dropUnsent();
  keptKeys(window.sessionStorage).forEach((key) => {
    window.sessionStorage.removeItem(key);
  });
  removeAllDrafts(window.sessionStorage);
  removeFormDrafts(window.sessionStorage);
  forgetProject();
}

// Session storage belongs to one tab: the others are told to forget their own copies.
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('pm.unsent') : undefined;
tabs?.addEventListener('message', forgetHere);

/** After signing out: the copies kept for a lost session go too, in every tab. */
export function forgetUnsent(): void {
  forgetHere();
  tabs?.postMessage('forget');
}

/** Whose a kept draft of a signed decision is. */
function signerOf(kept: string | null): unknown {
  try {
    return (JSON.parse(kept ?? '') as { identityId?: unknown }).identityId;
  } catch {
    return undefined;
  }
}

/** At sign-in: what another person left in this tab goes, seen by nobody. */
export function forgetOthers(identityId: string): void {
  const storage = window.sessionStorage;
  forgetProjectOfOthers(identityId);
  removeFormDrafts(storage, identityId);
  const mine = [`${UNSENT_PREFIX}:${identityId}:`, `${UNSENT_PREFIX}-note:${identityId}:`];
  for (const key of keptKeys(storage)) {
    if (!mine.some((start) => key.startsWith(start))) storage.removeItem(key);
  }
  const drafts = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');
  for (const key of drafts.filter((name) => name.startsWith(DRAFT_PREFIX))) {
    if (signerOf(storage.getItem(key)) !== identityId) storage.removeItem(key);
  }
}
