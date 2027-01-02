import { expect, type Page } from '@playwright/test';
import { DETAIL, noNotes } from './drawing-data';
import type { Storage } from './edge-server';
import { fakeServer, PROJECT } from './support';

// The sheet viewer on a page served by the edge: opening a drawing and reading what it drew.

export async function openDrawing(
  page: Page,
  origin: string,
  storage: Storage,
  permissions = ['drawing:view', 'drawing:download'],
) {
  await fakeServer(page, { signedIn: true, permissions });
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/notes')) return route.fulfill({ json: noNotes(url) });
      return route.fulfill({
        json: url.pathname.endsWith('/file')
          ? {
              url: `${storage.origin}/sheet.pdf?t=${storage.token}`,
              expiresAt: '2026-12-22T12:00:00.000Z',
              filename: 'sheet.pdf',
              contentType: 'application/pdf',
            }
          : DETAIL,
      });
    },
  );
  await page.goto(`${origin}/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`);
}

/** The grey level, 0 black to 255 white, at a point given as fractions of the sheet. */
const greyAt = (page: Page, x: number, y: number) =>
  page.getByRole('img', { name: /^Sheet of/ }).evaluate(
    (canvas: HTMLCanvasElement, point) => {
      const context = canvas.getContext('2d');
      if (!context || canvas.width < 300) return -1;
      const [red, , , alpha] = context.getImageData(
        Math.floor(point.x * canvas.width),
        Math.floor(point.y * canvas.height),
        1,
        1,
      ).data;
      return alpha === 0 ? -1 : (red ?? -1);
    },
    { x, y },
  );

export async function expectInk(page: Page, dark: readonly number[][], light: readonly number[][]) {
  for (const [x = 0, y = 0] of dark) {
    // Nothing drawn yet reads as -1, so both ends are waited for.
    await expect
      .poll(
        async () => {
          const grey = await greyAt(page, x, y);
          return grey >= 0 && grey < 60;
        },
        `dark at ${String(x)},${String(y)}`,
      )
      .toBe(true);
  }
  for (const [x = 0, y = 0] of light) {
    expect(await greyAt(page, x, y), `light at ${String(x)},${String(y)}`).toBeGreaterThan(200);
  }
}

/** The note that something in the file may not be on the screen. */
export const note = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'This is about the whole file' });
