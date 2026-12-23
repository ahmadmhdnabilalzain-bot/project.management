/** DXF to PDF with the real program, in the virtual environment its README sets up. */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PDFDocument } from '@cantoo/pdf-lib';
import { FONT_DIRECTORY } from '@pm/doc-templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDxfConverter } from '../../src/platform/documents/cad/dxf-converter.js';

const run = promisify(execFile);
const program = fileURLToPath(new URL('../../cad-converter/', import.meta.url));
const python = process.env['PM_CAD_PYTHON'] ?? join(program, '.venv/bin/python');
const fontDirectory = fileURLToPath(FONT_DIRECTORY);
let folder: string;

type Kind = 'full' | 'plain' | 'empty' | 'fonts' | 'sheets' | 'solids' | 'far' | 'broken';
const drawing = async (kind: Kind) => {
  const file = join(folder, `${kind}.dxf`);
  await run(python, [join(program, 'tests/make_sample.py'), kind, file]);
  return readFile(file);
};

beforeAll(async () => {
  if (!existsSync(python)) {
    throw new Error('The converter is not installed; see apps/api/cad-converter/README.md.');
  }
  folder = await mkdtemp(join(tmpdir(), 'pm-cad-test-'));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('a DXF drawing made into a PDF', () => {
  const convert = () => createDxfConverter({ pythonPath: python, fontDirectory });

  // A stand-in for a converter that a drawing has taken over: what it leaves is not to be trusted.
  const taken = async (script: string) => {
    const scriptPath = join(folder, `taken-${randomUUID()}.py`);
    await writeFile(scriptPath, script);
    return createDxfConverter({ pythonPath: python, fontDirectory, scriptPath, timeoutMs: 5_000 });
  };
  const REPORT = `open('report.json', 'w').write('{"pages": [], "problems": []}')\n`;

  it.each([
    [
      'a link to the settings of this process',
      `import os\nos.symlink('/proc/self/environ', 'out.pdf')\n`,
    ],
    ['a pipe that nobody writes to', `import os\nos.mkfifo('out.pdf')\n`],
  ])(
    'takes nothing from a converter that leaves %s',
    async (_what, script) => {
      const convertAsTaken = await taken(REPORT + script);

      await expect(convertAsTaken(new Uint8Array())).rejects.toMatchObject({ code: 'FAILED' });
    },
    8_000,
  );

  it('passes the program’s own tests, which include that it has no network', async () => {
    const done = await run(python, ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: program });

    expect(done.stderr).toContain('OK');
    // Among them are drawings that must be refused only once they have grown large.
  }, 300_000);

  it('draws the paper layout at its size and names what is missing or replaced', async () => {
    const made = await convert()(await drawing('full'));

    expect(made.pages).toEqual([
      { name: 'Layout1', widthMm: 420, heightMm: 297, scale: 'as-drawn' },
    ]);
    const [page] = (await PDFDocument.load(made.pdf)).getPages();
    expect(Math.round(page?.getWidth() ?? 0)).toBe(1191);
    expect(Math.round(page?.getHeight() ?? 0)).toBe(842);
    expect(made.problems).toEqual([
      { kind: 'missing-reference', name: 'site-plan.dwg', count: 1 },
      { kind: 'replaced-font', name: 'romans.shx', count: 1 },
      // The default text style of AutoCAD.
      { kind: 'replaced-font', name: 'txt', count: 1 },
    ]);
  });

  it('fits a drawing without a layout to a sheet and says it has no scale', async () => {
    const made = await convert()(await drawing('plain'));

    expect(made.pages).toEqual([{ name: 'Model', widthMm: 841, heightMm: 594, scale: 'fitted' }]);
    expect(made.problems.map((problem) => problem.kind)).toEqual(['no-layout']);
  });

  it.each([
    ['a file that is no drawing', () => Promise.resolve(Buffer.from('%PDF-1.7 not a drawing'))],
    ['a drawing with nothing in it', () => drawing('empty')],
  ])('refuses %s', async (what, source) => {
    const code = what.startsWith('a file') ? 'SOURCE_UNREADABLE' : 'NOTHING_TO_DRAW';

    await expect(convert()(await source())).rejects.toMatchObject({ code });
  });

  const named = (made: { problems: { kind: string; name: string }[] }) =>
    made.problems.map((problem) => `${problem.kind} ${problem.name}`).sort();

  it('names every font it does not have', async () => {
    const made = await convert()(await drawing('fonts'));

    expect(named(made)).toEqual(
      expect.arrayContaining([
        'replaced-font CorporateSans-Bold.ttf',
        'replaced-font simplex.shx',
        'replaced-font bigfont.shx',
      ]),
    );
  });

  it('makes a page of each paper layout at its own size', async () => {
    const made = await convert()(await drawing('sheets'));

    expect(made.pages.map((page) => [page.name, page.widthMm, page.heightMm])).toEqual([
      ['Layout1', 594, 420],
      ['Details', 297, 210],
    ]);
    expect((await PDFDocument.load(made.pdf)).getPageCount()).toBe(2);
    expect(named(made)).toContain('missing-image facade.jpg');
  });

  it('names the 3D parts it could not draw', async () => {
    const made = await convert()(await drawing('solids'));

    expect(made.problems.filter((p) => p.kind === 'not-drawn')).toEqual([
      { kind: 'not-drawn', name: '3DSOLID', count: 1 },
      { kind: 'not-drawn', name: 'REGION', count: 1 },
    ]);
  });

  it('draws a site plan far from the origin', async () => {
    const made = await convert()(await drawing('far'));

    expect(made.pages).toEqual([{ name: 'Model', widthMm: 841, heightMm: 594, scale: 'fitted' }]);
    // Lines and letters, not an empty sheet.
    expect(made.pdf.length).toBeGreaterThan(2_000);
  });

  it('refuses a file that was cut off, or says what it lost', async () => {
    const outcome = await convert()(await drawing('broken')).then(
      (made) => named(made),
      (error: unknown) => (error as { code: string }).code,
    );

    // Never a silent success.
    expect(typeof outcome === 'string' ? outcome : outcome.join(' ')).toMatch(
      /SOURCE_UNREADABLE|NOTHING_TO_DRAW|damaged-entity/,
    );
  });

  it('stops at its time limit', async () => {
    const quick = createDxfConverter({ pythonPath: python, fontDirectory, timeoutMs: 50 });

    await expect(quick(await drawing('plain'))).rejects.toMatchObject({ code: 'TIME_LIMIT' });
  });
});
