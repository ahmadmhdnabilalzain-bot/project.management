import { randomUUID } from 'node:crypto';
import { AttachmentRuntime } from './attachment.ports.js';

export class SystemAttachmentRuntime extends AttachmentRuntime {
  now(): Date {
    return new Date();
  }
  newId(): string {
    return randomUUID();
  }
}
