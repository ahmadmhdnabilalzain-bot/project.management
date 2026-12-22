/**
 * Compiles the compositor to JavaScript, so that tests start it with exactly the flags
 * production does. A TypeScript loader would need the rights those flags take away.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { basename, join } from 'node:path';
import ts from 'typescript';

const SOURCE = fileURLToPath(new URL('../../src/platform/documents/overlay/', import.meta.url));
const CACHE = fileURLToPath(new URL('../../node_modules/.cache/', import.meta.url));

/** A stand-in for the child, placed where it can use the compiled compositor. */
export async function addStandIn(entry: URL, standIn: URL): Promise<URL> {
  const placed = new URL(basename(fileURLToPath(standIn)), entry);
  await copyFile(standIn, placed);
  return placed;
}

/** The compiled child entry. `name` keeps test files that run side by side apart. */
export async function buildCompositor(name: string): Promise<URL> {
  const target = join(CACHE, `overlay-${name}`);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'package.json'), '{"type":"module"}');
  const files = (await readdir(SOURCE)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  for (const file of files) {
    const { outputText } = ts.transpileModule(await readFile(join(SOURCE, file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
    });
    await writeFile(join(target, file.replace(/\.ts$/, '.js')), outputText);
  }
  return pathToFileURL(join(target, 'compose-child.js'));
}
