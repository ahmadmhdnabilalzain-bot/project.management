/**
 * Reads a sheet's file in ranges over a signed link. The link expires while a sheet is open, so a
 * refused read asks for a new link once and tries again.
 */

/** Storage, or the file route, no longer gives this file to this reader. */
export class SheetRefusedError extends Error {
  override readonly name = 'SheetRefusedError';
}

/** The link now gives another file than the one being read: its offsets mean nothing there. */
export class SheetChangedError extends Error {
  override readonly name = 'SheetChangedError';
}

/** A read that failed for another reason. The message carries no address: it may be signed. */
export class SheetReadError extends Error {
  override readonly name = 'SheetReadError';
  constructor(readonly status: number) {
    super(`The file could not be read (status ${String(status)}).`);
  }
}

export interface SheetPart {
  readonly data: Uint8Array<ArrayBuffer>;
  /** Length of the whole file. */
  readonly total: number;
}

export interface SheetSource {
  /** Bytes from `begin` up to, not including, `end`. */
  read(begin: number, end: number, signal?: AbortSignal): Promise<SheetPart>;
}

const isRefused = (status: number): boolean => status === 401 || status === 403;

export function createSheetSource(firstUrl: string, renew: () => Promise<string>): SheetSource {
  let url = firstUrl;
  let renewal: Promise<void> | undefined;
  let seen: { readonly total: number; readonly etag: string | null } | undefined;

  /** Every read must come from the file the first one came from. */
  const sameFile = (total: number, etag: string | null) => {
    seen ??= { total, etag };
    if (seen.total !== total || seen.etag !== etag) {
      throw new SheetChangedError('The file changed while it was read.');
    }
  };

  /** Reads refused together share one new link. */
  const renewOnce = (): Promise<void> => {
    renewal ??= renew()
      .then((next) => {
        url = next;
      })
      .finally(() => {
        renewal = undefined;
      });
    return renewal;
  };

  return {
    async read(begin, end, signal) {
      const get = () =>
        fetch(url, {
          headers: { range: `bytes=${String(begin)}-${String(end - 1)}` },
          // A signed link is its own credential.
          credentials: 'omit',
          ...(signal ? { signal } : {}),
        });
      const used = url;
      let response = await get();
      if (isRefused(response.status)) {
        // Another read may have renewed the link while this one was on its way.
        if (url === used) await renewOnce();
        response = await get();
        if (isRefused(response.status)) throw new SheetRefusedError('The file was refused.');
      }
      if (!response.ok) throw new SheetReadError(response.status);
      const data = new Uint8Array(await response.arrayBuffer());
      // A server without range support sends the whole file.
      const total =
        response.status === 206
          ? Number(response.headers.get('content-range')?.split('/')[1])
          : data.length;
      if (!Number.isInteger(total)) throw new SheetReadError(response.status);
      sameFile(total, response.headers.get('etag'));
      return { data, total };
    },
  };
}
