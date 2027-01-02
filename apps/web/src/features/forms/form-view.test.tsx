/** A submitted form on screen: each answer under its row, every file, photos only when seen. */
import {
  listAttachmentsRoute,
  type AttachmentResponse,
  type FormSubmissionDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeForms, submission, SUBMISSION_ID, type FakeForms } from '../../test/fake-forms';
import { renderApp } from '../../test/render-app';

const FORM = `/projects/${TEST_PROJECT.projectId}/forms/${SUBMISSION_ID}`;
const text = (en: string) => ({ en, ar: en });
const FIRST = '0190c7a1-0000-7000-8000-0000000000f1';
const SECOND = '0190c7a1-0000-7000-8000-0000000000f2';
const GONE = '0190c7a1-0000-7000-8000-0000000000f3';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = async (server: FakeForms) => {
  const fake = fakeForms(server);
  const app = await renderApp({
    path: FORM,
    permissions: ['form_submission:view'],
    apiClient: fake.client,
  });
  return { ...app, call: fake.call };
};

const file = (id: string, filename: string, contentType = 'application/pdf'): AttachmentResponse =>
  ({ id, filename, status: 'clean', contentType }) as unknown as AttachmentResponse;

const submitted = (
  document: Record<string, unknown>,
  values: Record<string, unknown>,
): FormSubmissionDetail =>
  submission({
    status: 'submitted',
    revisionNo: 1,
    isMine: false,
    // A version never changes, and the engine compiles each once: every shape has its own.
    versionId: crypto.randomUUID(),
    document,
    values,
  });

const withSection = (section: Record<string, unknown>) => ({
  schema: 1,
  key: 'test.view',
  title: text('View'),
  kind: 'safety',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [section],
});

describe('a repeating part', () => {
  const shape = withSection({
    key: 'rails',
    title: text('Guard rails'),
    repeat: { min: 0, max: 5 },
    fields: [
      { key: 'where', type: 'text', label: text('Where'), maxLength: 40 },
      {
        key: 'fixed',
        type: 'check',
        label: text('Rail is fixed'),
        note: 'optional',
      },
    ],
  });

  it('keeps_each_answer_under_its_row_and_puts_the_row_that_failed_first', async () => {
    await open({
      record: submitted(shape, {
        rails: [
          {
            rowId: '0190c7a1-0000-7000-8000-00000000000a',
            where: 'Level 1',
            fixed: { value: 'yes' },
          },
          {
            rowId: '0190c7a1-0000-7000-8000-00000000000b',
            where: 'Level 2',
            fixed: { value: 'no', note: 'Loose.' },
          },
        ],
      }),
    });
    const second = await screen.findByRole('group', { name: 'Row 2' });
    const first = screen.getByRole('group', { name: 'Row 1' });
    expect(screen.getAllByRole('group', { name: /^Row/ })).toEqual([second, first]);
    const said = (row: HTMLElement) =>
      within(row)
        .getAllByRole('definition')
        .map((one) => one.textContent);
    expect(said(second)).toEqual(['Level 2', 'NoLoose.']);
    expect(said(first)).toEqual(['Level 1', 'Yes']);
  });
});

describe('the files of a submitted form', () => {
  const shape = withSection({
    key: 'main',
    title: text('Main'),
    fields: [{ key: 'papers', type: 'attachment', label: text('Papers'), max: 10 }],
  });

  it('are_read_page_by_page_and_one_that_was_removed_is_named_so', async () => {
    await open({
      record: submitted(shape, { papers: [FIRST, SECOND, GONE] }),
      intercept: (route, options) => {
        if (route.operationId !== listAttachmentsRoute.operationId) return undefined;
        const { cursor } = options?.query as { cursor?: string };
        return Promise.resolve({
          status: 200,
          data:
            cursor === undefined
              ? { items: [file(FIRST, 'first.pdf')], nextCursor: 'more' }
              : { items: [file(SECOND, 'second.pdf')], nextCursor: null },
        });
      },
    });
    expect(await screen.findByText('second.pdf')).toBeTruthy();
    expect(screen.getByText('first.pdf')).toBeTruthy();
    expect(screen.getByText('A removed file')).toBeTruthy();
  });
});

describe('a photo', () => {
  const shape = withSection({
    key: 'main',
    title: text('Main'),
    fields: [{ key: 'papers', type: 'attachment', label: text('Papers'), max: 10 }],
  });

  it('is_read_only_once_in_view_and_its_address_is_given_back', async () => {
    let show: () => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly seen: IntersectionObserverCallback) {}
        observe() {
          show = () => {
            this.seen(
              [{ isIntersecting: true } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
          };
        }
        disconnect = vi.fn();
      },
    );
    const read = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3]))));
    vi.stubGlobal('fetch', read);
    const made = vi.fn(() => 'blob:photo');
    const given = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: given }));

    const app = await open({
      record: submitted(shape, { papers: [FIRST] }),
      files: [file(FIRST, 'walkway.png', 'image/png')],
    });
    await screen.findByText('walkway.png');
    expect(read).not.toHaveBeenCalled();
    show();
    const picture = await screen.findByRole('img', { name: 'walkway.png' });
    expect(picture.getAttribute('src')).toBe('blob:photo');
    app.unmount();
    await waitFor(() => {
      expect(given).toHaveBeenCalledWith('blob:photo');
    });
  });
});
