import { describe, expect, it } from 'vitest';
import { TAKES_A_COPY_KEY } from '../../platform/authz/require-permission.decorator.js';
import { AttachmentController } from './attachment.controller.js';

describe('AttachmentController route marks', () => {
  it('marks the download as handing out a copy, so a suspended party taking one is audited', () => {
    const takesACopy = Reflect.getMetadata(
      TAKES_A_COPY_KEY,
      // The function Nest reads the metadata from; it is never called.
      Object.getOwnPropertyDescriptor(AttachmentController.prototype, 'download')?.value as object,
    ) as unknown;

    expect(takesACopy).toBe(true);
  });
});
