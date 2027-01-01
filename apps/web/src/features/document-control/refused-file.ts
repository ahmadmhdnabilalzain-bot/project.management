import type { AttachmentResponse } from '@pm/contracts';

export interface RefusedFile {
  readonly name: string;
  readonly reason: 'infected' | 'encrypted';
  /** What the revision has left to go out with: a checked file, one not checked yet, or none. */
  readonly fileLeft: 'ready' | 'waiting' | 'none';
}

const REMOVED: ReadonlySet<AttachmentResponse['status']> = new Set(['rejected', 'deleted']);

const isProtected = (file: AttachmentResponse) => file.refusalReason === 'encrypted';

/**
 * Whether the newest upload that arrived was refused, and what is left then. An upload still on its
 * way, or abandoned, says nothing about the one before it. What is left follows the server's
 * `revisionFile`: the newest file that was not discarded, and only if it passed the check.
 */
export function refusedFile(newestFirst: readonly AttachmentResponse[]): RefusedFile | null {
  const kept = newestFirst.filter((file) => !REMOVED.has(file.status));
  const newest = kept.find((file) => file.status !== 'pending_upload');
  if (newest === undefined || (newest.status !== 'infected' && !isProtected(newest))) return null;
  const standing = kept.find((file) => file.status !== 'infected');
  return {
    name: newest.filename,
    reason: isProtected(newest) ? 'encrypted' : 'infected',
    fileLeft:
      standing === undefined || isProtected(standing)
        ? 'none'
        : standing.status === 'clean'
          ? 'ready'
          : 'waiting',
  };
}
