import type { MarkupAnnotation } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { sealedLayer, pickTool, serveMarkup, type MarkupServer } from './markup-data';
import { planSheet, turnedSheet } from './sheet-fixtures';
import { seriousViolations } from './support';

// Marking a sheet with real pointer events, and the numbers that are sent.

const sheet = turnedSheet();
// More words than the box a click makes can hold.
const LONG_NOTE =
  'Move the floor drain 150 mm towards the shower, keep the fall of the screed at 1 in 80 and show the new position on the next revision.';

test.use({ viewport: { width: 1440, height: 900 } });

const surface = (page: Page) => page.getByTestId('mark-surface');
const saveState = (page: Page) => page.getByTestId('save-state');

async function ready(page: Page) {
  await expect(surface(page)).toBeVisible();
  await surface(page).scrollIntoViewIfNeeded();
}

/** A place on the sheet as fractions of the drawn page, in viewport pixels. */
async function place(page: Page, x: number, y: number) {
  const box = await page.locator('canvas[role="img"]').boundingBox();
  if (!box) throw new Error('No sheet.');
  return { x: box.x + box.width * x, y: box.y + box.height * y, width: box.width };
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await place(page, ...from);
  const b = await place(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

async function saved(server: MarkupServer, page: Page, count: number) {
  await expect.poll(() => server.draft?.annotations.length).toBe(count);
  await expect(saveState(page)).toHaveAttribute('data-state', 'saved');
  return server.draft?.annotations ?? [];
}

/** Within a third of a percent of the page: a pixel or two. */
function near(actual: readonly number[], expected: readonly number[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => {
    expect(Math.abs(value - (expected[i] ?? 0))).toBeLessThan(3_500);
    expect(Number.isInteger(value)).toBe(true);
  });
}

const rectOf = (mark: MarkupAnnotation | undefined) =>
  mark && 'rect' in mark.geometry ? mark.geometry.rect : [];

test('each tool sends the numbers of the contract, at any zoom', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);

  await pickTool(page, 'Rectangle');
  await drag(page, [0.1, 0.1], [0.3, 0.25]);
  let marks = await saved(server, page, 1);
  expect(marks[0]).toMatchObject({ page: 1, kind: 'rectangle' });
  near(rectOf(marks[0]), [100_000, 100_000, 200_000, 150_000]);
  // The first save has no version to match; later ones name the one they change.
  expect(server.saves[0]?.ifMatch).toBeUndefined();

  await pickTool(page, 'Revision cloud');
  await drag(page, [0.6, 0.5], [0.4, 0.35]);
  await pickTool(page, 'Highlighter');
  await drag(page, [0.5, 0.1], [0.7, 0.14]);
  await pickTool(page, 'Arrow');
  await drag(page, [0.2, 0.6], [0.35, 0.45]);
  await pickTool(page, 'Pen');
  await drag(page, [0.62, 0.3], [0.8, 0.3]);
  marks = await saved(server, page, 5);
  expect(server.saves.at(-1)?.ifMatch).toBeDefined();
  near(rectOf(marks[1]), [400_000, 350_000, 200_000, 150_000]);
  near(rectOf(marks[2]), [500_000, 100_000, 200_000, 40_000]);
  const arrow = marks[3];
  if (arrow?.kind !== 'arrow') throw new Error('No arrow.');
  near([...arrow.geometry.from, ...arrow.geometry.to], [200_000, 600_000, 350_000, 450_000]);
  const pen = marks[4];
  if (pen?.kind !== 'pen') throw new Error('No stroke.');
  near(
    [...(pen.geometry.points[0] ?? []), ...(pen.geometry.points.at(-1) ?? [])],
    [620_000, 300_000, 800_000, 300_000],
  );
  // A straight stroke is two points, however many times the pointer moved.
  expect(pen.geometry.points.length).toBeLessThanOrEqual(3);

  await pickTool(page, 'Text');
  const at = await place(page, 0.15, 0.7);
  await page.mouse.click(at.x, at.y);
  await page.getByLabel('Note on the sheet').fill(LONG_NOTE);
  await page.keyboard.press('Control+Enter');
  marks = await saved(server, page, 6);
  expect(marks[5]).toMatchObject({ kind: 'text', text: LONG_NOTE });
  near(rectOf(marks[5]).slice(0, 2), [150_000, 700_000]);
  // Every word is inside the box of the note.
  const isCut = await surface(page)
    .locator('foreignObject > div')
    .last()
    .evaluate((node) => node.scrollHeight > node.clientHeight + 1);
  expect(isCut).toBe(false);

  // Zoomed towards the pointer, the point under it stays under it, and marks stay where they are.
  const held = await place(page, 0.5, 0.5);
  await page.mouse.move(held.x, held.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -500);
  await page.mouse.wheel(0, -500);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await place(page, 0, 0)).width).toBeGreaterThan(held.width * 1.4);
  const after = await place(page, 0.5, 0.5);
  expect(Math.abs(after.x - held.x)).toBeLessThan(3);
  expect(Math.abs(after.y - held.y)).toBeLessThan(3);
  await pickTool(page, 'Rectangle');
  await drag(page, [0.48, 0.48], [0.52, 0.52]);
  marks = await saved(server, page, 7);
  near(rectOf(marks[6]), [480_000, 480_000, 40_000, 40_000]);
});

test('a turned and cropped page is measured as it is displayed', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  // 1200 by 800 once turned: wider than high.
  await expect
    .poll(async () => {
      const box = await page.locator('canvas[role="img"]').boundingBox();
      return box ? Math.round((box.width / box.height) * 10) / 10 : 0;
    })
    .toBe(1.5);
  await surface(page).scrollIntoViewIfNeeded();
  await pickTool(page, 'Revision cloud');
  await drag(page, [0.25, 0.25], [0.5, 0.5]);
  const marks = await saved(server, page, 1);
  expect(marks[0]).toMatchObject({ page: 2, kind: 'cloud' });
  near(rectOf(marks[0]), [250_000, 250_000, 250_000, 250_000]);
});

test('select, move, delete, undo and redo, by pointer and by keyboard', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Rectangle');
  await drag(page, [0.2, 0.2], [0.4, 0.4]);
  await saved(server, page, 1);

  await pickTool(page, 'Select');
  await drag(page, [0.2, 0.3], [0.3, 0.35]);
  await expect(page.getByTestId('mark-selection')).toBeAttached();
  await expect.poll(() => rectOf(server.draft?.annotations[0])[0]).toBeGreaterThan(290_000);
  near(rectOf(server.draft?.annotations[0]), [300_000, 250_000, 200_000, 200_000]);

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => rectOf(server.draft?.annotations[0])[0]).toBeGreaterThan(301_000);
  await page.keyboard.press('Delete');
  await saved(server, page, 0);
  await page.keyboard.press('Control+z');
  await saved(server, page, 1);
  await page.keyboard.press('Control+Shift+z');
  await saved(server, page, 0);

  // Without a pointer: a tool by its key, a mark in the middle of the view, moved by the arrows.
  await page.keyboard.press('c');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => server.draft?.annotations[0]?.kind).toBe('cloud');
  await expect(page.getByRole('list', { name: 'Marks: Your marks' })).toContainText(
    'Revision cloud, page 1',
  );
});

test('numbered comments point at a place and go out with the decision', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Comment');
  for (const [x, y, text] of [
    [0.3, 0.3, 'Door swing clashes with the basin'],
    [0.7, 0.6, 'Confirm the waterproofing upstand'],
  ] as const) {
    const at = await place(page, x, y);
    await page.mouse.click(at.x, at.y);
    await page.getByLabel('Comment on this place').fill(text);
    await page.getByRole('button', { name: 'Add comment' }).click();
    await expect(page.getByTestId('comment-pin').filter({ hasText: /\d/ }).last()).toBeVisible();
  }
  await expect(page.getByTestId('comment-pin')).toHaveText(['1', '2']);
  near(
    [server.comments[0]?.anchor?.x ?? 0, server.comments[0]?.anchor?.y ?? 0],
    [300_000, 300_000],
  );
  await expect(page.getByRole('region', { name: 'Comments' })).toContainText(
    'Confirm the waterproofing upstand',
  );

  await pickTool(page, 'Rectangle');
  await drag(page, [0.1, 0.1], [0.2, 0.2]);
  await saved(server, page, 1);
  await page.getByRole('radio', { name: /^A / }).check();
  await page.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'Sent with this decision: 1 mark and 2 comments.',
  );
  expect(await seriousViolations(page)).toEqual([]);
});

test('a lost session and a conflict keep the marks on the screen', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Rectangle');
  server.failWith = 409;
  await drag(page, [0.1, 0.1], [0.2, 0.2]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'conflict');
  await expect(surface(page).locator('[data-layer="mine"] rect')).toHaveCount(1);
  server.failWith = undefined;
  await page.getByRole('button', { name: 'Keep what is on this screen' }).click();
  await saved(server, page, 1);

  server.failWith = 503;
  await drag(page, [0.3, 0.3], [0.4, 0.4]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'offline');
  // Leaving now would lose the second mark, so the browser is told to ask.
  expect(
    await page.evaluate(
      () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(true);
  // The tab is loaded again, as after signing in: the mark is still there, and is saved.
  server.failWith = undefined;
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await saved(server, page, 2);
});

test('sealed layers are switched on and off, and nothing can be drawn', async ({ page }) => {
  const server = await serveMarkup(page, sheet, {
    initial: {
      isDecided: true,
      sealed: [
        sealedLayer({
          schema: 1,
          annotations: [
            { page: 1, kind: 'cloud', geometry: { rect: [100_000, 100_000, 200_000, 200_000] } },
          ],
        }),
      ],
    },
  });
  await ready(page);
  await expect(surface(page).locator('path')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Pen', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /Harbour Consult/ }).uncheck();
  await expect(surface(page).locator('path')).toHaveCount(0);
  expect(server.saves).toEqual([]);
});

test('a finger draws until a stylus is used, then only moves the sheet', async ({
  page,
  context,
}) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Pen');
  const cdp = await context.newCDPSession(page);
  const touch = async (type: string, points: { x: number; y: number; id: number }[]) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points } as never);
  };
  const stylus = async (type: string, x: number, y: number) => {
    await cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      pointerType: 'pen',
      clickCount: 1,
    } as never);
  };
  const a = await place(page, 0.2, 0.2);
  const b = await place(page, 0.4, 0.2);

  await touch('touchStart', [{ x: a.x, y: a.y, id: 1 }]);
  await touch('touchMove', [{ x: b.x, y: b.y, id: 1 }]);
  await touch('touchEnd', []);
  await saved(server, page, 1);

  // Two fingers move and zoom; they leave no line.
  await touch('touchStart', [{ x: a.x, y: a.y, id: 1 }]);
  await touch('touchStart', [
    { x: a.x, y: a.y, id: 1 },
    { x: b.x, y: b.y, id: 2 },
  ]);
  await touch('touchMove', [
    { x: a.x - 60, y: a.y, id: 1 },
    { x: b.x + 60, y: b.y, id: 2 },
  ]);
  await touch('touchEnd', []);
  await expect.poll(async () => (await place(page, 0, 0)).width).toBeGreaterThan(a.width * 1.3);
  await expect(surface(page).locator('[data-layer="mine"] polyline')).toHaveCount(1);

  const c = await place(page, 0.3, 0.3);
  await stylus('mousePressed', c.x, c.y);
  await stylus('mouseMoved', c.x + 40, c.y + 20);
  await stylus('mouseReleased', c.x + 40, c.y + 20);
  await saved(server, page, 2);
  // A resting palm after the stylus draws nothing.
  await touch('touchStart', [{ x: c.x + 100, y: c.y + 100, id: 1 }]);
  await touch('touchMove', [{ x: c.x + 60, y: c.y + 60, id: 1 }]);
  await touch('touchEnd', []);
  await expect(surface(page).locator('[data-layer="mine"] polyline')).toHaveCount(2);
});

test('filling the window covers the rest of the page', async ({ page }) => {
  await serveMarkup(page, sheet);
  await ready(page);
  await page.getByRole('button', { name: 'Fill the window' }).click();
  // Nothing of the page behind, such as the decision panel beside the sheet, shows through.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const outside: string[] = [];
        for (let x = 20; x < window.innerWidth; x += 40) {
          for (let y = 10; y < window.innerHeight; y += 30) {
            const hit = document.elementFromPoint(x, y);
            if (hit && !hit.closest('[data-expanded]')) outside.push(hit.tagName);
          }
        }
        return outside;
      }),
    )
    .toEqual([]);
  // The window says which sheet it is, and leads back to the decision.
  await expect(page.locator('[data-expanded]')).toContainText('MT-SHD-AR-021');
  await expect(page.locator('[data-expanded]')).toContainText('Level 5 toilet block layout');
  await page.getByRole('button', { name: 'Go to your decision' }).click();
  await expect(page.locator('[data-expanded]')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /^A / })).toBeFocused();
});

test('in the full window the keyboard stays with the sheet', async ({ page }) => {
  await serveMarkup(page, sheet);
  await ready(page);
  await page.getByRole('button', { name: 'Fill the window' }).click();
  const outside: string[] = [];
  for (let presses = 0; presses < 25; presses += 1) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const element = document.activeElement;
      return !element || element === document.body || element.closest('[data-expanded]')
        ? ''
        : element.outerHTML.slice(0, 80);
    });
    if (at) outside.push(at);
  }
  expect(outside).toEqual([]);
  await page.getByRole('button', { name: 'Leave full window' }).click();
  await expect(page.locator('[inert]')).toHaveCount(0);
});

for (const width of [1440, 820]) {
  test(`the tools and the zoom are one row at ${String(width)} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await serveMarkup(page, planSheet());
    await ready(page);
    const rows = () =>
      page.evaluate(() => {
        const bars = [...document.querySelectorAll('[role="toolbar"]')];
        const tops = bars.flatMap((bar) =>
          [...bar.querySelectorAll('button')].map((button) => {
            const box = button.getBoundingClientRect();
            return Math.round((box.top + box.height / 2) / 8);
          }),
        );
        return new Set(tops).size;
      });
    await expect.poll(rows).toBe(1);
    // Every tool is still there.
    for (const name of ['Select', 'Rectangle', 'Highlighter', 'Text', 'Comment']) {
      await pickTool(page, name);
      await expect.poll(rows).toBe(1);
    }
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.getByRole('button', { name: '150% Fit width' })).toHaveText('150%');
  });
}

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 820, height: 700 }, hasTouch: true });

  test('two fingers move the page while drawing, one finger with the hand', async ({
    page,
    context,
  }) => {
    const server = await serveMarkup(page, sheet);
    await ready(page);
    const cdp = await context.newCDPSession(page);
    const touch = async (type: string, points: { x: number; y: number; id: number }[]) => {
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points } as never);
    };
    const scrolled = () => page.evaluate(() => window.scrollY);
    const swipe = async (fingers: number) => {
      const a = await place(page, 0.3, 0.5);
      const at = (dy: number) =>
        Array.from({ length: fingers }, (_, i) => ({ x: a.x + i * 80, y: a.y - dy, id: i + 1 }));
      await touch('touchStart', at(0).slice(0, 1));
      if (fingers > 1) await touch('touchStart', at(0));
      for (const dy of [40, 80, 120]) await touch('touchMove', at(dy));
      await touch('touchEnd', []);
    };

    await pickTool(page, 'Rectangle');
    let before = await scrolled();
    await swipe(2);
    await expect.poll(scrolled).toBeGreaterThan(before + 50);
    await expect(saveState(page)).toHaveAttribute('data-state', 'saved');
    expect(server.saves).toEqual([]);

    await pickTool(page, 'Move the sheet');
    await surface(page).scrollIntoViewIfNeeded();
    before = await scrolled();
    await swipe(1);
    await expect.poll(scrolled).toBeGreaterThan(before + 50);
  });
});
