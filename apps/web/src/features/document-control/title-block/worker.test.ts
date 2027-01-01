// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { findTitleBlock, type Word } from '@pm/contracts/title-block';
import { inWorker, type Reader } from './in-worker';
import { answerFor, runReadJob, type ReadJob } from './job';

const job: ReadJob = { kind: 'words', words: [], paperMm: [841, 594] };
const reader = (answer: (worker: Reader) => void): Reader => {
  const worker: Reader = {
    onmessage: null,
    onerror: null,
    terminate: vi.fn(),
    postMessage: () => {
      answer(worker);
    },
  };
  return worker;
};
const call = (worker: Reader, name: 'onmessage' | 'onerror', event: object) => {
  (worker[name] as ((event: object) => void) | null)?.(event);
};

describe('the reader in its worker', () => {
  it('gives the answer and ends the worker', async () => {
    const worker = reader((w) => {
      call(w, 'onmessage', { data: { values: { number: 'A-1' } } });
    });

    await expect(inWorker(() => worker, job, 1000)).resolves.toEqual({
      values: { number: 'A-1' },
    });
    expect(worker.terminate).toHaveBeenCalled();
  });

  it.each([
    ['never answers', () => undefined, 'too long'],
    [
      'fails',
      (w: Reader) => {
        call(w, 'onerror', {});
      },
      'could not be read',
    ],
  ])('ends a worker that %s', async (_what, answer, said) => {
    const worker = reader(answer);

    await expect(inWorker(() => worker, job, 20)).rejects.toThrow(said);
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('says at once when the reading failed in the worker', async () => {
    const worker = reader((w) => {
      call(w, 'onmessage', { data: { failed: true } });
    });

    await expect(inWorker(() => worker, job, 60_000)).rejects.toThrow('could not be read');
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('turns a failure of the job into an answer, which an error alone would not give', async () => {
    const broken = {
      kind: 'dxf',
      file: { size: 1, text: () => Promise.reject(new Error('gone')) },
    } as unknown as ReadJob;

    await expect(answerFor(broken)).resolves.toEqual({ failed: true });
  });

  it('reads a DXF from the file itself', async () => {
    const source = '0\nATTRIB\n10\n0\n20\n0\n40\n2\n1\nA-101\n2\nDWG_NO\n';

    await expect(runReadJob({ kind: 'dxf', file: new Blob([source]) })).resolves.toEqual({
      values: { number: 'A-101' },
      paperMm: undefined,
    });
  });
});

describe('a sheet made to be slow', () => {
  const word = (text: string, x: number): Word => ({ text, x, y: 10, size: 2 });

  it('with thousands of labels is answered at once, with nothing for that field', () => {
    const words = Array.from({ length: 20_000 }, (_, i) =>
      word(i % 2 === 0 ? 'DWG No.' : `A-${String(i)}`, i),
    );
    const before = performance.now();

    expect(findTitleBlock(words)).toEqual({});
    expect(performance.now() - before).toBeLessThan(2000);
  });

  it('with a run of endless text is cut short', () => {
    const found = findTitleBlock([word('TITLE', 0), word(`Lobby ${'x'.repeat(100_000)}`, 6)]);

    expect(found.title?.length ?? 0).toBeLessThanOrEqual(500);
  });
});
