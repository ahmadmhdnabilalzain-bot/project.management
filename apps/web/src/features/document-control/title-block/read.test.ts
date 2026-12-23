import { describe, expect, it, vi } from 'vitest';
import { combine, readTitleBlock, untilStopped } from './read';

const close = vi.fn();
// A PDF whose page never arrives, as the library may leave one.
vi.mock('../sheet-renderer', () => ({
  openChosenPdf: () =>
    Promise.resolve({ document: { getPage: () => new Promise(() => undefined) }, close }),
}));

describe('what a DXF and a PDF of one drawing say together', () => {
  it('fills from either, and takes neither where they disagree', () => {
    expect(
      combine([
        { source: 'dxf', values: { number: 'A-101', revision: 'A' } },
        { source: 'pdf', values: { number: 'A-101', revision: 'B', scale: '1:50' } },
      ]),
    ).toEqual({ values: { number: 'A-101', scale: '1:50' }, from: ['dxf', 'pdf'] });
  });

  it('is nothing where nothing was found', () => {
    expect(combine([{ source: 'pdf', values: {}, paperMm: [841, 594] }])).toBeNull();
  });
});

describe('a reading that does not end', () => {
  it('is given up, and what it opened is closed', async () => {
    const close = vi.fn();
    const stop = new AbortController();
    const never = new Promise<never>(() => undefined);
    const given = untilStopped(never, stop.signal).finally(close);

    stop.abort();

    await expect(given).rejects.toThrow('too long');
    expect(close).toHaveBeenCalled();
  });
});

describe('a PDF whose page never arrives', () => {
  it('is given up when its time is up, and closed', async () => {
    const stop = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
    const given = readTitleBlock([new File(['%PDF'], 'A-1.pdf')]);
    // Once the reading waits for the page.
    await new Promise((resolve) => setTimeout(resolve, 50));

    stop.abort();

    await expect(given).resolves.toBeNull();
    expect(close).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
