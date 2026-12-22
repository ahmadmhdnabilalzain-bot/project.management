import { expect, test, type Page } from '@playwright/test';
import {
  buildApp,
  contentSecurityPolicy,
  startEdge,
  startStorage,
  type Server,
  type Storage,
} from './edge-server';
import { cmykJpegSheet, cmykVectorSheet, iccColourSheet, spotColourSheet } from './sheet-fixtures';
import { expectInk, note, openDrawing } from './sheet-viewer';

// CMYK and profiled colour, common on real sheets, is drawn whole and raises no note: under the
// edge's policy, which keeps the library's colour engine from starting, and under one that lets
// it start, where the profile we serve is used.

const BOX = [[0.25, 0.75]];
const PROFILE = /\/assets\/pdfjs-[^/]+\/iccs\/.+\.icc$/;
const APPROXIMATE = 'colours are approximate';

let file = cmykVectorSheet();
let storage: Storage;
let asInstalled: Server;
let withColourEngine: Server;
let app: Awaited<ReturnType<typeof buildApp>>;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  app = await buildApp();
  storage = await startStorage(() => file);
  const policy = await contentSecurityPolicy(storage.origin);
  const relaxed = policy.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
  expect(relaxed).not.toBe(policy);
  asInstalled = await startEdge(app.dir, policy);
  withColourEngine = await startEdge(app.dir, relaxed);
});

test.afterAll(async () => {
  await Promise.all([asInstalled.close(), withColourEngine.close(), storage.close(), app.remove()]);
});

/** Everything the page logs, as one text. */
function consoleOf(page: Page): () => string {
  const lines: string[] = [];
  page.on('console', (message) => lines.push(message.text()));
  return () => lines.join('\n');
}

const approximateLines = (log: string) =>
  log.split('\n').filter((line) => line.includes(APPROXIMATE)).length;

async function expectNoNote(page: Page) {
  await expectInk(page, BOX, []);
  // Long enough for a warning to have arrived.
  await page.waitForTimeout(500);
  await expect(note(page)).toHaveCount(0);
}

for (const [name, make] of [
  ['CMYK line work', cmykVectorSheet],
  ['a CMYK JPEG picture', cmykJpegSheet],
  ['a spot colour', spotColourSheet],
  ['a colour with an unreadable profile', iccColourSheet],
] as const) {
  test(`draws ${name} with no note under the edge's policy`, async ({ page }) => {
    file = make();
    await openDrawing(page, asInstalled.origin, storage);
    await expectNoNote(page);
  });
}

for (const [name, make] of [
  ['CMYK line work', cmykVectorSheet],
  ['a CMYK JPEG picture', cmykJpegSheet],
  ['a spot colour', spotColourSheet],
] as const) {
  test(`draws ${name} through the profile where the colour engine can start`, async ({ page }) => {
    file = make();
    const log = consoleOf(page);
    const profile = page.context().waitForEvent('response', (r) => PROFILE.test(r.url()));
    await openDrawing(page, withColourEngine.origin, storage);
    expect((await profile).status()).toBe(200);
    await expectNoNote(page);
    expect(approximateLines(log())).toBe(0);
  });
}

test('logs one line and shows no note when the profile does not load', async ({ page }) => {
  file = cmykVectorSheet();
  const log = consoleOf(page);
  await page.context().route(PROFILE, (route) => route.abort());
  await openDrawing(page, withColourEngine.origin, storage);
  await expectNoNote(page);
  await expect.poll(() => approximateLines(log())).toBe(1);
});
