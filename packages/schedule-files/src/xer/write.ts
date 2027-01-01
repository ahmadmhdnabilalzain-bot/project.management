/**
 * The programme written back into the imported file (design programme.md §7.3): a value that did
 * not change keeps the file's own text, so a programme without edits gives back the same bytes.
 * Without an imported file the same steps fill an empty one.
 */
import type { IsoDate } from '@pm/progress';
import type { FileProgramme } from '../model.js';
import { type CodePage, decodeXer } from '../decode.js';
import { encoder, XerDocument } from './document.js';
import { readAll } from './read.js';
import { emptyFile } from './write-empty.js';
import { writeRows } from './write-rows.js';

/** What the calculation gives an activity whose result is not the imported file's. */
export interface CalculatedDates {
  readonly earlyStart: IsoDate;
  readonly earlyFinish: IsoDate;
  readonly lateStart: IsoDate | null;
  readonly lateFinish: IsoDate | null;
  readonly totalFloatDays: number | null;
}

export interface XerExport {
  /** The imported file; without one the whole file is built from the programme. */
  readonly original?: Uint8Array | undefined;
  /** Of the imported file, when the caller knows it. */
  readonly codePage?: CodePage | undefined;
  readonly programme: FileProgramme;
  /** By activity key. */
  readonly calculated?: ReadonlyMap<string, CalculatedDates> | undefined;
}

export function writeXer({ original, codePage, programme, calculated }: XerExport): Uint8Array {
  const base = original ?? emptyFile(programme.projectStart);
  // A file built here is ours: UTF-8.
  const page = original === undefined ? 'utf-8' : decodeXer(base, codePage).codePage;
  const document = new XerDocument(base);
  writeRows({
    document,
    was: readAll(base, { codePage: page === 'ascii' ? undefined : page }),
    now: programme,
    calculated: calculated ?? new Map(),
    encode: encoder(page),
  });
  return document.toBytes();
}
