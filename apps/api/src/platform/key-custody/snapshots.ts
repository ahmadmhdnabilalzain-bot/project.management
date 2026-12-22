import { open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * The snapshot files. A file is complete or absent: it is written under another name and renamed.
 * The age of a backup is read from the file itself, so it survives a restart of the guard.
 */
const NAME = /^store-(\d{8}T\d{6}Z)\.snap$/;
const PART = '.part';
/** gzip's first two bytes: a snapshot is a gzipped archive, an error page is not. */
const GZIP = Buffer.from([0x1f, 0x8b]);
const HOUR_MS = 3_600_000;

export class SnapshotDirectory {
  constructor(private readonly directory: string) {}

  /** When the newest complete snapshot was taken, or null when there is none. */
  async newest(): Promise<Date | null> {
    const names = await this.list();
    const last = names.at(-1);
    return last === undefined ? null : (await stat(path.join(this.directory, last))).mtime;
  }

  /** Takes one snapshot with `take` and keeps it only when it looks like a snapshot. */
  async add(now: Date, take: (file: string) => Promise<void>): Promise<string> {
    const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
    const file = path.join(this.directory, `store-${stamp}.snap`);
    const part = `${file}${PART}`;
    await rm(part, { force: true });
    try {
      await take(part);
      await this.assertGzip(part);
      await rename(part, file);
    } finally {
      await rm(part, { force: true });
    }
    return file;
  }

  /** Removes snapshots older than `keepDays`, and never the newest one. */
  async prune(now: Date, keepDays: number): Promise<number> {
    const names = (await this.list()).slice(0, -1);
    const limit = now.getTime() - keepDays * 24 * HOUR_MS;
    let removed = 0;
    for (const name of names) {
      const file = path.join(this.directory, name);
      if ((await stat(file)).mtime.getTime() < limit) {
        await rm(file);
        removed += 1;
      }
    }
    return removed;
  }

  /** Complete snapshots, oldest first (the names sort by time). */
  private async list(): Promise<string[]> {
    return (await readdir(this.directory)).filter((name) => NAME.test(name)).sort();
  }

  private async assertGzip(file: string): Promise<void> {
    const handle = await open(file, 'r');
    try {
      const head = Buffer.alloc(GZIP.length);
      await handle.read(head, 0, head.length, 0);
      if (!head.equals(GZIP)) {
        throw Object.assign(new Error('What the store sent is not a snapshot.'), {
          code: 'KEY_STORE_NOT_A_SNAPSHOT',
        });
      }
    } finally {
      await handle.close();
    }
  }
}
