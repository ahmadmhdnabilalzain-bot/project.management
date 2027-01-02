import type { ReviewComment } from '@pm/contracts';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import enDocumentControl from '../../../locales/en/document-control.json';
import arDocumentControl from '../../../locales/ar/document-control.json';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { renderUi } from '../../../test/render-ui';
import { CommentEntry } from './comment-entry';

vi.mock('./provider', () => ({
  useMarkup: () => ({ canComment: false, files: new Map() }),
}));
vi.mock('./use-place', () => ({ usePlace: () => () => '' }));

const Entry = withNamespace(
  'document-control',
  { en: enDocumentControl, ar: arDocumentControl },
  CommentEntry,
);

const comment = (aiAssisted: boolean): ReviewComment & { number: number; colour: 'markup-1' } => ({
  commentId: '0190c7a1-0000-7000-8000-00000000e001',
  stepId: '0190c7a1-0000-7000-8000-00000000e002',
  stepKey: 'consultantReview',
  state: 'draft',
  mine: true,
  organisationId: '0190c7a1-0000-7000-8000-00000000e003',
  organisationName: 'Gulf Design',
  body: 'Show the clear width.',
  lang: 'en',
  anchor: null,
  requiresAction: null,
  aiAssisted,
  rowVersion: 1,
  createdAt: '2027-01-01T08:00:00.000Z',
  number: 1,
  colour: 'markup-1',
});

describe('a comment that began as an AI hint', () => {
  it.each([
    [true, 1],
    [false, 0],
  ])('says_so_once_and_only_then (%s)', async (aiAssisted, times) => {
    const { container } = await renderUi(
      <ul>
        <Entry comment={comment(aiAssisted)} idPrefix="" />
      </ul>,
    );
    await screen.findByText('Show the clear width.');
    expect(container.textContent.split('AI hint')).toHaveLength(times + 1);
  });
});
