/**
 * The photos of a draft, put on the blocker the server made of it. Each is named after its own id,
 * so that a repeat after a lost signal finds it there and adds no second copy.
 */
import {
  completeAttachmentRoute,
  createAttachmentRoute,
  listAttachmentsRoute,
} from '@pm/contracts';
import type { ApiClient } from '../../api/client';
import { sendFile, sha256Of } from '../submittals/upload-transfer';
import { refusal } from './offline/refusal';
import type { Photo } from './offline/outbox';

const COMPLETE_TIMEOUT_MS = 60_000;
const EXTENSION: Readonly<Record<string, string>> = { 'image/png': 'png' };

/** Never the name the camera or the person gave it. */
const nameOf = ({ photoId, type }: Photo): string =>
  `photo-${photoId.slice(0, 8)}.${EXTENSION[type] ?? 'jpg'}`;

/** The blocker the photos go to, and whose they are. */
export interface PhotoTarget {
  readonly projectId: string;
  readonly blockerId: string;
  readonly actingAs: string;
}

export async function uploadPhotos(
  client: ApiClient,
  target: PhotoTarget,
  photos: readonly Photo[],
  photoSent: (photoId: string) => Promise<void>,
): Promise<void> {
  if (photos.length === 0) return;
  const { projectId, blockerId, actingAs } = target;
  const listed = await client.call(listAttachmentsRoute, {
    actingAs,
    params: { projectId },
    query: { recordType: 'blocker', recordId: blockerId, limit: '50' },
  });
  if (listed.status !== 200) throw refusal(listAttachmentsRoute.operationId, listed);
  const there = new Set(
    listed.data.items
      .filter((file) => file.status !== 'pending_upload')
      .map((file) => file.filename),
  );
  for (const photo of photos) {
    const filename = nameOf(photo);
    if (!there.has(filename)) await upload(client, target, filename, photo);
    await photoSent(photo.photoId);
  }
}

async function upload(
  client: ApiClient,
  { projectId, blockerId, actingAs }: PhotoTarget,
  filename: string,
  photo: Photo,
): Promise<void> {
  const body = new File([photo.bytes], filename, { type: photo.type });
  const slot = await client.call(createAttachmentRoute, {
    actingAs,
    params: { projectId },
    body: {
      recordType: 'blocker',
      recordId: blockerId,
      filename,
      contentType: photo.type,
      sizeBytes: body.size,
    },
    // A new key each time: a stored answer would hand back an upload address that has run out.
    idempotencyKey: crypto.randomUUID(),
  });
  if (slot.status !== 201) throw refusal(createAttachmentRoute.operationId, slot);
  await sendFile({
    url: slot.data.upload.url,
    headers: slot.data.upload.headers,
    body,
    onProgress: () => undefined,
  });
  const done = await client.call(completeAttachmentRoute, {
    actingAs,
    params: { projectId, attachmentId: slot.data.attachment.id },
    body: { sha256: await sha256Of(body) },
    timeoutMs: COMPLETE_TIMEOUT_MS,
  });
  if (done.status !== 200) throw refusal(completeAttachmentRoute.operationId, done);
}
