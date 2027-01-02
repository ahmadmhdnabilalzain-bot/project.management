import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import { type ObjectHead, ObjectStorage } from './object-storage.js';

/** Raised by every call when no bucket is configured (non-production only; production refuses to start). */
export class StorageNotConfiguredError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.serviceUnavailable,
      503,
      'File storage is not available in this environment.',
    );
  }
}

/**
 * Bound when no `S3_*` variables are set. It is an explicit, loud "not configured" state,
 * not a substitute store: nothing is saved anywhere.
 */
export class UnconfiguredObjectStorage extends ObjectStorage {
  list(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  presignPut(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  presignGet(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  head(): Promise<ObjectHead | undefined> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  copy(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  digest(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  readStream(): AsyncIterable<Uint8Array> {
    throw new StorageNotConfiguredError();
  }
  readBytes(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  put(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  putPending(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
  delete(): Promise<never> {
    return Promise.reject(new StorageNotConfiguredError());
  }
}
