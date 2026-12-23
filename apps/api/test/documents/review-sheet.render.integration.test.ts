/** A signed review sheet loses no text, whatever the length of its record number. */
import { reviewSheetV1 } from '@pm/doc-templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rendererFor, requestFor } from '../support/document-samples.js';
import { startRenderer, type RendererFixture } from '../support/renderer.js';

const LONGEST = 'REGISTER/OF/MATERIAL/'.repeat(8).slice(0, 160);

let renderer: RendererFixture;

beforeAll(async () => {
  renderer = await startRenderer();
}, 600_000);

afterAll(async () => {
  await renderer.stop();
});

describe('a signed review sheet on the pinned renderer', () => {
  it.each([
    { locale: 'en', number: 'SUB-DXB1-0042' },
    { locale: 'ar', number: 'SUB-DXB1-0042' },
    { locale: 'en', number: LONGEST },
    { locale: 'ar', number: LONGEST },
  ] as const)('loses no text ($locale, $number)', async ({ locale, number }) => {
    const bundle = reviewSheetV1.compose({
      locale,
      theme: { organisation: 'Host' },
      data: {
        project: { name: 'Marina tower', code: 'DXB1' },
        submittal: {
          number,
          title: 'Lobby floor stone',
          kind: 'mas',
          revision: '1',
          submittedOn: '2026-12-01',
        },
        submittedBy: 'Contracting company',
        documents: [{ number: `${number}-200`, title: 'a.pdf', revision: '1' }],
        review: {
          outcome: 'revise_and_resubmit',
          organisation: 'Engineering consultants',
          reviewerName: 'Sara Al Mansoori',
          reviewerPosition: 'Resident engineer',
          reviewedOn: '2026-12-23',
          receivedOn: '2026-09-30',
          dueOn: '2026-09-30',
          resubmitBy: '2026-09-30',
          chain: { complete: true },
        },
        comments: [{ text: 'Resubmit with the test report.', requiresAction: true }],
        stamp: { name: 'Engineering consultants' },
        signature: {
          signerName: 'Sara Al Mansoori '.repeat(8).slice(0, 120).trim(),
          signerPosition: 'Resident engineer '.repeat(7).slice(0, 120).trim(),
          signedOn: '2026-12-23',
          signedAt: '14:06',
          reference: '9f2c4a7b1d8e',
        },
      },
    });

    // The renderer refuses a file that lost any character, the running footer included.
    const { pageCount } = await rendererFor(renderer).render(requestFor(bundle));

    expect(pageCount).toBeGreaterThan(0);
  });
});
