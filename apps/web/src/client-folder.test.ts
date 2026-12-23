// @vitest-environment node
import { Buffer } from 'node:buffer';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadClientBranding } from '@pm/client-config';
import { PRODUCT_MODULES } from '@pm/contracts';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientFolder, DEFAULT_CLIENT_DIR, masterBranding } from '../vite-plugins/client-folder';
import { showcase } from '../vite-plugins/showcase';

const WEB = resolve(import.meta.dirname, '..');
const REPOSITORY = resolve(WEB, '..', '..');
const EXAMPLE = join(REPOSITORY, 'packages', 'client-config', 'example');

describe('the client folder of this repository', () => {
  it('is valid against the product (this is the check a client copy runs)', () => {
    expect(() => loadClientBranding(DEFAULT_CLIENT_DIR, masterBranding())).not.toThrow();
  });

  it('holds only the README in the master, so an upgrade never conflicts with a copy', () => {
    const names = readdirSync(DEFAULT_CLIENT_DIR);
    // A client copy is recognised by its manifest and owns everything in the folder.
    if (!names.includes('manifest.yaml')) expect(names).toEqual(['README.md']);
  });

  it('lists in its guide every part that can be switched off', () => {
    const guide = readFileSync(join(DEFAULT_CLIENT_DIR, 'README.md'), 'utf8');
    const row = guide.split('\n').find((line) => line.includes('`modules.json`')) ?? '';
    const listed = /parts that can be off are (.*?)(?:;|\. |$)/.exec(row)?.[1] ?? '';
    const switchable = Object.entries(PRODUCT_MODULES)
      .filter(([, module]) => module.kind === 'switchable')
      .map(([id]) => id);

    expect([...listed.matchAll(/`([a-z-]+)`/g)].map(([, id]) => id).sort()).toEqual(
      switchable.sort(),
    );
    for (const [id, module] of Object.entries(PRODUCT_MODULES)) {
      if (module.kind !== 'switchable') continue;
      for (const needed of module.requires) {
        expect(row).toMatch(new RegExp(`\\x60${id}\\x60 needs [^;|]*\\x60${needed.module}\\x60`));
      }
    }
  });

  it('has an example of every option that the product accepts', () => {
    const example = loadClientBranding(EXAMPLE, masterBranding());
    expect(example.client?.slug).toBe('example-developments');
    expect(example.disabledModules).not.toEqual([]);
    expect(Object.keys(example.labels.ar)).not.toEqual([]);
    expect(Object.keys(example.theme)).toEqual(['light', 'dark']);
    expect(example.logo).not.toBeNull();
  });
});

/** Runs the real web build for a client folder and returns every text file it wrote. */
async function buildWith(dir: string): Promise<{ text: string; files: string[] }> {
  const result = await build({
    root: WEB,
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    plugins: [
      clientFolder(dir),
      showcase(false),
      (await import('@vitejs/plugin-react')).default(),
      (await import('@tailwindcss/vite')).default(),
    ],
    build: { write: false },
  });
  const outputs = [result].flat().flatMap((item) => ('output' in item ? item.output : []));
  const text = outputs
    .map((item) =>
      item.type === 'chunk'
        ? item.code
        : typeof item.source === 'string'
          ? item.source
          : Buffer.from(item.source).toString('utf8'),
    )
    .join('\n');
  return { text, files: outputs.map((item) => item.fileName) };
}

describe('the web build', () => {
  const empty = mkdtempSync(join(tmpdir(), 'client-'));
  const example = mkdtempSync(join(tmpdir(), 'client-'));
  let plain: Awaited<ReturnType<typeof buildWith>>;
  let branded: Awaited<ReturnType<typeof buildWith>>;

  beforeAll(async () => {
    cpSync(EXAMPLE, example, { recursive: true });
    plain = await buildWith(empty);
    branded = await buildWith(example);
  }, 120_000);
  afterAll(() => {
    rmSync(empty, { recursive: true, force: true });
    rmSync(example, { recursive: true, force: true });
  });

  it('is the product when the folder is empty', () => {
    expect(plain.text).toContain('<title>MubinFlow - Project Management</title>');
    expect(plain.text).toContain('/brand/mubinflow-wordmark-ink.svg');
    expect(plain.files.filter((file) => file.startsWith('brand/client/'))).toEqual([]);
    expect(plain.text).not.toContain('Example Sites');
  });

  it('carries the client name, words, colours and logo', () => {
    expect(branded.text).toContain('<title>Example Sites - Site Management</title>');
    expect(branded.text).toContain('Overview');
    expect(branded.text).toContain('نظرة عامة');
    expect(branded.text).toContain('#1f4e9c');
    expect(branded.text).toContain('/brand/client/logo-light.svg');
    expect(branded.files).toEqual(
      expect.arrayContaining(['brand/client/logo-light.svg', 'brand/client/logo-dark.svg']),
    );
  });

  it('stops with the file and the reason when the folder is wrong', async () => {
    const broken = mkdtempSync(join(tmpdir(), 'client-'));
    cpSync(EXAMPLE, broken, { recursive: true });
    rmSync(join(broken, 'labels', 'ar'), { recursive: true });
    await expect(buildWith(broken)).rejects.toThrow(/labels\/ar\/shell\.json/);
    rmSync(broken, { recursive: true, force: true });
  }, 60_000);
});
