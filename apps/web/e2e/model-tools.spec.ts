/**
 * Section and measurement on a tablet, by touch, in a real browser: the model is drawn by the
 * real viewer, so a press is answered by what is on the picture.
 */
import { expect, test, type Page } from '@playwright/test';
import { BOX, MODEL, readyModel } from './model-data';
import { seriousViolations } from './support';

test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

/** As the viewer frames it: a vertical field of view of 45 degrees around the whole model. */
const HALF_VIEW = Math.PI / 8;
/** How far inside a corner the finger lands, in pixels. */
const OFF_CORNER = 9;

/** Where a point of the box's front face is on the page, seen from the front. */
async function frontOfBox(page: Page) {
  await page.getByRole('application').scrollIntoViewIfNeeded();
  const frame = await page.getByRole('application').boundingBox();
  if (!frame) throw new Error('The model has no picture.');
  const [width, height, depth] = BOX;
  const aspect = frame.width / frame.height;
  const narrower = Math.min(HALF_VIEW, Math.atan(Math.tan(HALF_VIEW) * aspect));
  const away = Math.hypot(...BOX) / 2 / Math.sin(narrower);
  // Half of what the picture shows at the front face, in metres.
  const half = (away - depth / 2) * Math.tan(HALF_VIEW);
  return (x: number, y: number) => ({
    x: frame.x + (frame.width / 2) * (1 + (x - width / 2) / (half * aspect)),
    y: frame.y + (frame.height / 2) * (1 - (y - height / 2) / half),
  });
}

async function openFromTheFront(page: Page) {
  await readyModel(page);
  await page.goto(MODEL);
  await expect(page.getByRole('checkbox', { name: 'Ground' })).toBeVisible();
  // The status line empties when every part has arrived.
  await expect(page.getByText('Loading part')).toBeHidden();
  await page.getByRole('button', { name: 'From the front' }).tap();
}

const tapAt = (page: Page, { x, y }: { x: number; y: number }) => page.touchscreen.tap(x, y);

test('two taps measure from corner to corner', async ({ page }) => {
  await openFromTheFront(page);
  const [width] = BOX;
  await page.getByRole('button', { name: 'Measure' }).tap();
  const at = await frontOfBox(page);
  const left = at(0, 0);
  const right = at(width, 0);

  await tapAt(page, { x: left.x + OFF_CORNER, y: left.y - OFF_CORNER });
  await tapAt(page, { x: right.x - OFF_CORNER, y: right.y - OFF_CORNER });

  // Exactly the width of the box: both fingers were caught by a corner.
  await expect(page.getByText(`Distance: ${String(width)} m`, { exact: true })).toBeVisible();
  await expect(page.getByText('Not a surveyed dimension.')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('what is cut away cannot be measured', async ({ page }) => {
  await openFromTheFront(page);
  await page.getByLabel('Section').selectOption('y');
  await page.getByRole('slider', { name: 'Where the cut is' }).fill('1');
  await expect(page.getByText('1 m of 3 m')).toBeVisible();
  await page.getByRole('button', { name: 'Measure' }).tap();
  const at = await frontOfBox(page);
  const [width] = BOX;

  await tapAt(page, at(width / 2, 2));
  await expect(page.getByText('Press the first point.')).toBeVisible();
  await tapAt(page, at(width / 2, 0.5));

  await expect(page.getByText('Press the second point.')).toBeVisible();
});
