/** What a worker does with a Tesseract that reads Arabic, one that does not, and none. */
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bindScanReading } from './scan-reading.js';

// The stand-in is a shell script, which the confinement would not let start; the real program and
// the real launcher are met in `ocr/recognizer.test.ts`.
vi.mock('../../process/confine.js', () => ({
  confinementProblem: () => Promise.resolve(null),
  confined: (command: string, args: string[]) => ({ command, args }),
  programFolder: () => '/',
}));

let folder: string;

/** A stand-in program: it lists both languages and reads a picture as `body` says. */
async function program(name: string, body: string): Promise<string> {
  const bin = join(folder, name, 'bin');
  await mkdir(bin, { recursive: true });
  const path = join(bin, 'tesseract');
  await writeFile(
    path,
    `#!/bin/sh\nif [ "$1" = --list-langs ]; then echo ara eng; exit 0; fi\n${body}\n`,
  );
  await chmod(path, 0o755);
  return path;
}

const bound = async (tesseractPath: string | null) => {
  const documents = { bindRecognizer: vi.fn() };
  const logger = { error: vi.fn() };
  const held = await bindScanReading(tesseractPath, documents, logger);
  return { held: [...held], documents, logger };
};

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'scan-reading-'));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('the reading of scans', () => {
  it('is bound where the Arabic words come out, with the setting that keeps the line', async () => {
    const path = await program(
      'reads',
      `case "$*" in *textord_noise_rejrows=0*) printf '%s\\n' 'الحجر الطبيعي' > "$2.txt" ;; *) : > "$2.txt" ;; esac`,
    );

    const { held, documents, logger } = await bound(path);

    expect(held).toEqual([]);
    expect(documents.bindRecognizer).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['drops the words without an error', `: > "$2.txt"`, 'did not come out'],
    ['fails', 'exit 1', 'FAILED'],
  ])('is held, and said why, where the program %s', async (how, body, why) => {
    const { held, documents, logger } = await bound(await program(how.replaceAll(' ', '-'), body));

    expect(held).toEqual(['documents.ocr']);
    expect(documents.bindRecognizer).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'SCANS_NOT_READ' }),
      expect.stringContaining(why),
    );
  });

  it('stops the start where the program is not installed', async () => {
    await expect(bound('/nowhere/tesseract')).rejects.toThrow('is needed');
  });

  it('is left alone where reading scans is not switched on', async () => {
    const { held, documents } = await bound(null);

    expect(held).toEqual([]);
    expect(documents.bindRecognizer).not.toHaveBeenCalled();
  });
});
