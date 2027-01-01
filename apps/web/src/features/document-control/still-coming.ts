import type { AttachmentResponse } from '@pm/contracts';

/** A file in one of these states may still turn out clean by itself. */
export const isStillComing = (file: Pick<AttachmentResponse, 'status'>): boolean =>
  file.status === 'pending_upload' || file.status === 'quarantined';
