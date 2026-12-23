/** A review sheet with numbers as long as a project's pattern gives still loses no text. */
import { reviewSheetV1 } from '@pm/doc-templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rendererFor, requestFor } from '../support/document-samples.js';
import { startRenderer, type RendererFixture } from '../support/renderer.js';

const NUMBER = 'REGISTER/OF/MATERIAL/'.repeat(8).slice(0, 160);

let renderer: RendererFixture;

beforeAll(async () => {
  renderer = await startRenderer();
}, 600_000);

afterAll(async () => {
  await renderer.stop();
});

describe('the review sheet with the longest record numbers', () => {
  it.each(['en', 'ar'] as const)('loses no text (%s)', async (locale) => {
    const bundle = reviewSheetV1.compose({
      locale,
      theme: { organisation: 'Host' },
      data: {
        project: { name: 'Marina tower', code: 'DXB1' },
        submittal: {
          number: NUMBER,
          title: 'Lobby floor stone',
          kind: 'mas',
          revision: '1',
          submittedOn: '2026-12-01',
        },
        submittedBy: 'Contracting company',
        documents: [{ number: `${NUMBER}-200`, title: 'a.pdf', revision: '1' }],
        review: {
          outcome: 'revise_and_resubmit',
          organisation: 'Engineering consultants',
          reviewerName: 'Sara Al Mansoori',
          reviewerPosition: 'Resident engineer',
          reviewedOn: '2026-12-23',
          chain: { complete: true },
        },
        comments: [{ text: 'Resubmit with the test report.', requiresAction: true }],
        stamp: { name: 'Engineering consultants' },
        signature: {
          signerName: 'Sara Al Mansoori',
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
