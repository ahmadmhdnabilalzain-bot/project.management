/**
 * Compiles the page renderer's process to JavaScript, so that tests start it with exactly the flags
 * production does (as `overlay-build.ts` does for the compositor).
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const DOCUMENTS = fileURLToPath(new URL('../../src/platform/documents/', import.meta.url));
const CACHE = fileURLToPath(new URL('../../node_modules/.cache/', import.meta.url));

/** The compiled child entry. `name` keeps test files that run side by side apart. */
export async function buildPageRenderer(name: string): Promise<URL> {
  const target = join(CACHE, `ocr-${name}`);
  await rm(target, { recursive: true, force: true });
  const sources = (await readdir(join(DOCUMENTS, 'ocr')))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => `ocr/${file}`);
  for (const file of [...sources, 'overlay/watchdog.ts']) {
    const { outputText } = ts.transpileModule(await readFile(join(DOCUMENTS, file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
    });
    const placed = join(target, file.replace(/\.ts$/, '.js'));
    await mkdir(join(placed, '..'), { recursive: true });
    await writeFile(placed, outputText);
  }
  await writeFile(join(target, 'package.json'), '{"type":"module"}');
  return pathToFileURL(join(target, 'ocr', 'render-child.js'));
}
