import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileGroup } from '../drawing-files';
import { useTitleBlocks } from './use-title-blocks';

const { readTitleBlock } = vi.hoisted(() => ({ readTitleBlock: vi.fn() }));
vi.mock('./read', () => ({ readTitleBlock }));

/** Each reading waits until the test answers it. */
let answers: ((title: string) => void)[] = [];
beforeEach(() => {
  answers = [];
  readTitleBlock.mockReset();
  readTitleBlock.mockImplementation(
    () =>
      new Promise((resolve) => {
        answers.push((title) => {
          resolve({ values: { title }, from: ['pdf'] });
        });
      }),
  );
});

const group = (stem: string): FileGroup => ({
  id: stem.toLowerCase(),
  stem,
  files: [new File(['x'], `${stem}.pdf`)],
});
const open = (groups: readonly FileGroup[]) =>
  renderHook((now: readonly FileGroup[]) => useTitleBlocks(now), { initialProps: groups });
const answer = (index: number, title: string) =>
  act(async () => {
    answers[index]?.(title);
    await Promise.resolve();
  });

describe('reading the chosen drawings', () => {
  it('takes them a few at a time', async () => {
    open(Array.from({ length: 10 }, (_, i) => group(`A-${String(i)}`)));

    await waitFor(() => {
      expect(readTitleBlock).toHaveBeenCalledTimes(2);
    });
    await answer(0, 'first');

    await waitFor(() => {
      expect(readTitleBlock).toHaveBeenCalledTimes(3);
    });
  });

  it('takes the offer off while other files of the name are read', async () => {
    const view = open([group('A-1')]);
    await answer(0, 'old');
    await waitFor(() => {
      expect(view.result.current['a-1']?.values.title).toBe('old');
    });

    view.rerender([group('A-1')]);

    await waitFor(() => {
      expect(view.result.current['a-1']).toBeUndefined();
    });
  });

  it('drops the reading of files that were replaced meanwhile', async () => {
    const view = open([group('A-1')]);
    view.rerender([group('A-1')]);
    await waitFor(() => {
      expect(answers).toHaveLength(2);
    });

    await answer(1, 'new');
    await answer(0, 'old');

    expect(view.result.current['a-1']?.values.title).toBe('new');
  });
});
