/**
 * Prints test HTML on the pinned renderer at an exact page size, with the bundled fonts. It
 * bypasses the document port on purpose: that one checks the furniture of platform documents,
 * which a drawing and a markup layer do not have.
 */
import { readFile } from 'node:fs/promises';
import { FONT_DIRECTORY, FONT_FAMILIES } from '@pm/doc-templates';
import type { RendererFixture } from './renderer.js';

const FACES = FONT_FAMILIES.map(
  ({ family, regular }) => `@font-face{font-family:'${family}';src:url('${regular.name}')}`,
).join('');
const STACK = FONT_FAMILIES.map(({ family }) => `'${family}'`).join(',');

/** One `body` per page, each `width` by `height` points. */
export async function printPages(
  renderer: RendererFixture,
  pages: readonly { width: number; height: number; body: string }[],
): Promise<Uint8Array> {
  const sheets = pages
    .map(
      ({ width, height, body }, i) =>
        `<style>@page p${String(i)}{size:${String(width)}pt ${String(height)}pt;margin:0}</style>` +
        `<section style="page:p${String(i)};position:relative;overflow:hidden;` +
        `break-after:page;width:${String(width)}pt;height:${String(height - 1)}pt">${body}</section>`,
    )
    .join('');
  const html =
    `<!doctype html><meta charset="utf-8"><style>${FACES}` +
    `body{margin:0;font-family:${STACK};font-size:14pt}div{position:absolute}` +
    `</style>${sheets}`;

  const form = new FormData();
  form.append('files', new Blob([html]), 'index.html');
  for (const { regular } of FONT_FAMILIES) {
    const bytes = await readFile(new URL(regular.name, FONT_DIRECTORY));
    form.append('files', new Blob([bytes]), regular.name);
  }
  form.append('preferCssPageSize', 'true');
  form.append('printBackground', 'true');
  const credentials = Buffer.from(`${renderer.username}:${renderer.password}`).toString('base64');
  const response = await fetch(new URL('forms/chromium/convert/html', renderer.url), {
    method: 'POST',
    headers: { authorization: `Basic ${credentials}` },
    body: form,
  });
  if (!response.ok) throw new Error(`renderer answered ${String(response.status)}`);
  return new Uint8Array(await response.arrayBuffer());
}
