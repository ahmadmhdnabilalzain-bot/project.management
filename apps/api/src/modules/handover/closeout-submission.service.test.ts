import { describe, expect, it } from 'vitest';
import { manifestOf } from './closeout-submission.service.js';

const file = (attachmentId: string, sizeBytes: number) => ({
  attachmentId,
  drawingRevisionId: null,
  name: 'a.pdf',
  sizeBytes,
});

describe('the manifest of a round', () => {
  it('does not depend on the order the files were sent in', () => {
    const files = [file('a', 1), file('b', 2)];

    expect(manifestOf(files)).toBe(manifestOf([...files].reverse()));
    expect(manifestOf(files)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes with a file, its size or a linked drawing', () => {
    const base = manifestOf([file('a', 1)]);

    expect(manifestOf([file('a', 2)])).not.toBe(base);
    expect(manifestOf([file('b', 1)])).not.toBe(base);
    expect(
      manifestOf([
        file('a', 1),
        { attachmentId: null, drawingRevisionId: 'r', name: 'A-1', sizeBytes: 0 },
      ]),
    ).not.toBe(base);
  });
});
