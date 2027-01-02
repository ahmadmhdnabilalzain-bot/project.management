import { describe, expect, it } from 'vitest';
import { Outbox } from '../../platform/events/outbox.js';
import { CanonicalCopyOnClean } from './attachment.canonical-copy.js';
import type { AttachmentRecord } from './attachment.model.js';

const file = (declaredContentType: string) =>
  ({
    id: 'a',
    recordType: 'drawing_revision',
    recordId: 'r',
    projectId: 'p',
    protectedFor: 'o',
    sha256: 'ab'.repeat(32),
    declaredContentType,
  }) as unknown as AttachmentRecord;

const hook = (wants: object, converts: boolean) =>
  new CanonicalCopyOnClean({ get: () => wants }, new Outbox(), converts);

describe('what is asked for when a file turns clean', () => {
  const both = { canonicalCopy: true, drawingConversion: true };

  it.each([
    ['a PDF on a type that wants copies', both, false, 'application/pdf', true],
    ['a drawing file where drawings are converted', both, true, 'image/vnd.dxf', true],
    ['a drawing file where they are not', both, false, 'image/vnd.dxf', false],
    [
      'a drawing file on a type that converts none',
      { canonicalCopy: true },
      true,
      'image/vnd.dxf',
      false,
    ],
    ['a picture', both, true, 'image/png', false],
    [
      'the text of a Word file on a type that wants copies',
      both,
      false,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      true,
    ],
    [
      'a spreadsheet on a type that wants none',
      {},
      false,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      false,
    ],
  ])('%s', (_what, wants, converts, type, asked) => {
    expect(hook(wants, converts).for(file(type)) !== undefined).toBe(asked);
  });
});
