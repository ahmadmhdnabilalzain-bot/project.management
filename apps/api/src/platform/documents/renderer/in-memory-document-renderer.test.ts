import { transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_EN, SAMPLE_TRANSMITTAL_EN } from '@pm/doc-templates/fixtures';
import { describe, expect, it } from 'vitest';
import { rendererUnavailable } from './errors.js';
import { InMemoryDocumentRenderer } from './in-memory-document-renderer.js';

const request = {
  bundle: transmittalV1.compose({
    data: SAMPLE_TRANSMITTAL_EN,
    theme: SAMPLE_THEME_EN,
    locale: 'en',
  }),
  createdAt: new Date('2026-03-17T08:00:00Z'),
  correlationId: 'job-1',
};

describe('the in-memory renderer', () => {
  it('records_requests_and_answers_the_same_file_for_the_same_bundle', async () => {
    const renderer = new InMemoryDocumentRenderer();
    const first = await renderer.render(request);
    const second = await renderer.render(request);
    expect(second.sha256).toBe(first.sha256);
    expect(renderer.requests).toHaveLength(2);
  });

  it('fails_once_when_told_to', async () => {
    const renderer = new InMemoryDocumentRenderer();
    renderer.failNextWith(rendererUnavailable('down', { retryable: true }));
    await expect(renderer.render(request)).rejects.toMatchObject({ retryable: true });
    await expect(renderer.render(request)).resolves.toMatchObject({ pageCount: 1 });
  });
});
