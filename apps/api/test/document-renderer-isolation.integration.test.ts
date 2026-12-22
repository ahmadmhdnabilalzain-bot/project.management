/**
 * What a page can reach if markup ever got past the templates (threat T-20). Each payload goes
 * straight to the renderer. A second instance without the hardening flags runs the same page
 * and must be caught calling out, which proves the listener would have seen a leak.
 */
import { FONT_FACE_CSS, FONT_STACK, pageFurnitureCss } from '@pm/doc-templates';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TestContainers } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { anyFont, rendererFor, requestFor, sampleBundle } from './support/document-samples.js';
import { inspectPdf } from './support/pdf-inspect.js';
import { readRendererService, type RendererFixture, startRenderer } from './support/renderer.js';
import type { PdfContentReader } from '../src/platform/documents/renderer/index.js';

let listener: Server;
let hits: string[] = [];
let hardened: RendererFixture;
let open: RendererFixture;
let outside: string;
const cleanups: (() => Promise<void>)[] = [];

/**
 * Addresses inside the instance and its cloud. An unhardened instance fails the whole render
 * on one that does not answer here, so the control run leaves them out.
 */
const INTERNAL = `<img src="http://169.254.169.254/latest/meta-data/">
<iframe src="http://169.254.169.254/latest/meta-data/"></iframe>
<iframe src="http://127.0.0.1:3000/health"></iframe><iframe src="http://[::1]:3000/health"></iframe>
<iframe src="file:///etc/passwd"></iframe><object data="file:///proc/self/environ"></object>`;

function hostilePage(withInternal: boolean): string {
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8">
<link rel="stylesheet" href="${outside}/stylesheet">
<style>@import url('${outside}/import');body{background:url('${outside}/background')}</style>
<style>${FONT_FACE_CSS}body{font-family:${FONT_STACK}}</style>
<style>@page{size:A4;margin:18mm}${pageFurnitureCss(sampleBundle('en').footer)}</style>
</head><body><p>VISIBLE-MARKER</p>
<img src="${outside}/image"><iframe src="${outside}/frame"></iframe>
<object data="${outside}/object"></object>
${withInternal ? INTERNAL : ''}
<script>fetch('${outside}/script');document.body.append('SCRIPT-RAN')</script>
</body></html>`;
}

async function textOf(
  fixture: RendererFixture,
  withInternal = true,
  readContent?: PdfContentReader,
): Promise<string> {
  const bundle = { ...sampleBundle('en'), indexHtml: hostilePage(withInternal) };
  const { pdf } = await rendererFor(fixture, readContent).render(requestFor(bundle));
  const pages = await inspectPdf(pdf);
  return pages.flatMap((page) => page.items.map((item) => item.text)).join(' ');
}

beforeAll(async () => {
  listener = createServer((request, response) => {
    hits.push(request.url ?? '');
    response.end('leaked');
  });
  await new Promise<void>((resolve) => listener.listen(0, resolve));
  const { port } = listener.address() as AddressInfo;
  await TestContainers.exposeHostPorts(port);
  outside = `http://host.testcontainers.internal:${port}`;
  const { environment } = await readRendererService();
  const credentialsOnly = Object.fromEntries(
    Object.entries(environment).filter(([key]) => key.includes('BASIC_AUTH')),
  );
  const started = await Promise.allSettled([
    startRenderer(),
    // The image as shipped, fonts included: its leaked frame declares no font of its own.
    startRenderer({ environment: credentialsOnly, tmpfs: ['/tmp:mode=1777', '/home/gotenberg'] }),
  ]);
  for (const result of started) {
    if (result.status === 'fulfilled') cleanups.push(() => result.value.stop());
  }
  const [first, second] = started;
  if (first.status === 'rejected') throw first.reason;
  if (second.status === 'rejected') throw second.reason;
  [hardened, open] = [first.value, second.value];
}, 600_000);

afterAll(async () => {
  await Promise.all(cleanups.map((stop) => stop()));
  listener.close();
});

describe('a hostile page on the render instance', () => {
  it('reaches_nothing_reads_no_local_file_and_runs_no_script', async () => {
    hits = [];
    const text = await textOf(hardened);
    expect(hits).toEqual([]);
    expect(text).toContain('VISIBLE-MARKER');
    expect(text).not.toMatch(/root:|:\/bin\/|BASIC_AUTH|SCRIPT-RAN|"status"|leaked/);
  });

  it('would_have_been_caught_on_an_unhardened_instance', async () => {
    hits = [];
    // The leaked frame is drawn in a font of the image, which the renderer would refuse.
    const text = await textOf(open, false, anyFont);
    expect(hits).toEqual(expect.arrayContaining(['/image', '/frame', '/script']));
    expect(text).toContain('SCRIPT-RAN');
  });

  it('cannot_read_what_an_earlier_request_uploaded', async () => {
    const first = sampleBundle('en');
    await rendererFor(hardened).render(
      requestFor({
        ...first,
        assets: [{ name: 'other-tenant.txt', bytes: Buffer.from('FIRST-TENANT') }],
      }),
    );
    const snoop = `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"></head><body>
<p>SECOND</p><iframe src="other-tenant.txt"></iframe></body></html>`;
    const second = rendererFor(hardened).render(
      requestFor({ ...sampleBundle('en'), indexHtml: snoop }),
    );
    // Each request has its own directory, so the file simply is not there.
    await expect(second).rejects.toMatchObject({
      detail: expect.stringContaining('ERR_FILE_NOT_FOUND') as unknown,
    });
  });
});
