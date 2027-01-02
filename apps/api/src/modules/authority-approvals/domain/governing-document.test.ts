import { describe, expect, it } from 'vitest';
import { governingDocument, type FiledDocument } from './governing-document.js';

const TODAY = '2026-06-15';
const doc = (file: FiledDocument['file'], extra: Partial<FiledDocument> = {}): FiledDocument => ({
  file,
  accepted: false,
  expiresOn: null,
  ...extra,
});

describe('which document a requirement is judged from', () => {
  const held = doc('clean', { accepted: true });

  it.each(['checking', 'refused', 'clean'] as const)(
    'keeps the accepted one in force while a newer file is %s and not accepted',
    (file) => {
      expect(governingDocument([doc(file), held], true, TODAY).governing).toBe(held);
    },
  );

  it('passes to the newer one once it is accepted, or once scanned where nobody accepts', () => {
    const accepted = doc('clean', { accepted: true });
    expect(governingDocument([accepted, held], true, TODAY).governing).toBe(accepted);
    const scanned = doc('clean');
    expect(governingDocument([scanned, held], false, TODAY).governing).toBe(scanned);
    expect(governingDocument([doc('checking'), held], false, TODAY).governing).toBe(held);
  });

  it('counts a refused file as never filed', () => {
    expect(governingDocument([doc('refused')], false, TODAY)).toEqual({
      inForce: null,
      governing: null,
    });
  });

  it('shows where the newest filing stands once the one in force has expired', () => {
    const old = doc('clean', { accepted: true, expiresOn: '2026-06-14' });
    const newer = doc('checking');
    expect(governingDocument([newer, old], true, TODAY).governing).toBe(newer);
    expect(governingDocument([doc('refused'), old], true, TODAY).governing).toBe(old);
  });

  it('is still in force on its last day', () => {
    const last = doc('clean', { accepted: true, expiresOn: TODAY });
    expect(governingDocument([doc('checking'), last], true, TODAY).governing).toBe(last);
  });
});
