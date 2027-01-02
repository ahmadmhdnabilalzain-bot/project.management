import { describe, expect, it } from 'vitest';
import { addDsrNoteRequestSchema, updateDsrNoteRequestSchema } from './report-notes.js';

const note = { kind: 'safety', text: 'Edge protection missing on level 3.' };

describe('a note of a daily report', () => {
  it('is in English at the site as a whole unless it says otherwise', () => {
    expect(addDsrNoteRequestSchema.parse(note)).toMatchObject({ lang: 'en', locationId: null });
  });

  it.each([
    ['another kind', { kind: 'incident' }],
    ['no words', { text: '   ' }],
    ['an amount of money', { text: 'The fine is AED 5,000.' }],
    ['a company named by the caller', { ownerOrgId: 'a0000000-0000-4000-8000-000000000001' }],
  ])('refuses %s', (_what, wrong) => {
    expect(addDsrNoteRequestSchema.safeParse({ ...note, ...wrong }).success).toBe(false);
  });

  it('takes a replay id when it is added and not when it is rewritten', () => {
    const clientId = 'a0000000-0000-4000-8000-000000000001';

    expect(addDsrNoteRequestSchema.safeParse({ ...note, clientId }).success).toBe(true);
    expect(updateDsrNoteRequestSchema.safeParse({ ...note, clientId }).success).toBe(false);
  });
});
