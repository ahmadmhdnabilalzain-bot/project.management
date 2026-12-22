import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSheetSource,
  SheetChangedError,
  SheetReadError,
  SheetRefusedError,
} from './sheet-source';

const FIRST = 'https://files.example/a.pdf?sig=first';
const SECOND = 'https://files.example/a.pdf?sig=second';

const part = (from: number, to: number, total: number) =>
  new Response(new Uint8Array(to - from), {
    status: 206,
    headers: { 'content-range': `bytes ${String(from)}-${String(to - 1)}/${String(total)}` },
  });

/** Serves ranges to whoever holds the link that is good now. */
function storage(goodUrl: () => string) {
  const fetched = vi.fn((url: string, init: { headers: { range: string } }) => {
    const [from = 0, to = 0] = init.headers.range.slice('bytes='.length).split('-').map(Number);
    const isGood = url === goodUrl();
    return Promise.resolve(isGood ? part(from, to + 1, 100) : new Response('', { status: 403 }));
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

afterEach(() => vi.unstubAllGlobals());

describe('the sheet source', () => {
  it('reads_a_range_and_learns_the_length_of_the_file', async () => {
    const fetched = storage(() => FIRST);
    const source = createSheetSource(FIRST, vi.fn());
    const result = await source.read(10, 20);
    expect(result).toMatchObject({ total: 100 });
    expect(result.data).toHaveLength(10);
    expect(fetched).toHaveBeenCalledWith(FIRST, {
      headers: { range: 'bytes=10-19' },
      credentials: 'omit',
    });
  });

  it('renews_an_expired_link_once_and_carries_on', async () => {
    let good = FIRST;
    storage(() => good);
    const renew = vi.fn(() => Promise.resolve(SECOND));
    const source = createSheetSource(FIRST, renew);
    await source.read(0, 10);
    good = SECOND;
    // Two reads refused together ask for one link.
    await Promise.all([source.read(10, 20), source.read(20, 30)]);
    expect(renew).toHaveBeenCalledTimes(1);
    await source.read(30, 40);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('gives_up_as_refused_when_the_new_link_is_refused_too', async () => {
    storage(() => 'nobody');
    const renew = vi.fn(() => Promise.resolve(SECOND));
    await expect(createSheetSource(FIRST, renew).read(0, 10)).rejects.toBeInstanceOf(
      SheetRefusedError,
    );
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('passes_on_a_refusal_to_give_a_new_link', async () => {
    storage(() => 'nobody');
    const source = createSheetSource(FIRST, () =>
      Promise.reject(new SheetRefusedError('The link was refused.')),
    );
    await expect(source.read(0, 10)).rejects.toBeInstanceOf(SheetRefusedError);
  });

  it('reports_another_failure_without_the_address', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 500 })));
    const failure = createSheetSource(FIRST, vi.fn()).read(0, 10);
    await expect(failure).rejects.toBeInstanceOf(SheetReadError);
    await expect(failure).rejects.not.toThrow(/sig=/);
  });

  it.each([
    ['length', { total: 120, etag: '"a"' }],
    ['tag', { total: 100, etag: '"b"' }],
  ])('refuses_a_file_that_changed_its_%s_between_reads', async (_, then) => {
    let file = { total: 100, etag: '"a"' };
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(new Uint8Array(10), {
          status: 206,
          headers: { 'content-range': `bytes 0-9/${String(file.total)}`, etag: file.etag },
        }),
      ),
    );
    const source = createSheetSource(FIRST, vi.fn());
    await source.read(0, 10);
    file = then;
    await expect(source.read(10, 20)).rejects.toBeInstanceOf(SheetChangedError);
  });

  it('takes_the_whole_file_from_a_server_without_ranges', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array(100))));
    await expect(createSheetSource(FIRST, vi.fn()).read(0, 10)).resolves.toMatchObject({
      total: 100,
    });
  });
});
