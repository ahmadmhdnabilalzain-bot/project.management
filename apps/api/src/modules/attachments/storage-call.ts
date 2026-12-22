import { ObjectStorageError } from '../../platform/storage/index.js';
import { AttachmentStorageUnavailableError } from './attachment.errors.js';

/** Storage failures become a 503 with the provider error as `cause`; the client never sees it. */
export async function callStorage<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      throw new AttachmentStorageUnavailableError({ cause: error });
    }
    throw error;
  }
}
