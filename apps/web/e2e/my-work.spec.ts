import { expect, test } from '@playwright/test';
import { seriousViolations, signIn, switchToArabic, update, workItem } from './support';

const WORK = [
  workItem(1, '2000-01-01T06:00:00.000000Z'),
  workItem(2, '2099-01-01T06:00:00.000000Z'),
  workItem(3, null),
];

test('the work comes first, opens by keyboard, and stands beside the updates', async ({ page }) => {
  await signIn(page, { work: WORK, updates: [update(1, 'A step is waiting for you')] });
  await page.goto('/my-work');
  const work = page.getByRole('region', { name: 'Waiting for you' });
  await expect(work.getByRole('heading', { level: 3 })).toHaveText([
    'Overdue',
    'Coming up',
    'No due date',
  ]);
  await expect(page.getByText('3 waiting, 1 overdue')).toBeVisible();
  const updates = page.getByRole('region', { name: 'Updates' });
  const [left, right] = [await work.boundingBox(), await updates.boundingBox()];
  expect(right?.x).toBeGreaterThan((left?.x ?? 0) + (left?.width ?? 0));
  expect(await seriousViolations(page)).toEqual([]);

  await work.getByRole('link', { name: 'Review: Lobby floor stone' }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/document-control\/submittals\//);
});

test('a record sent back says what to do with it', async ({ page }) => {
  await signIn(page, { work: [workItem(1, null, { kind: 'resubmitReturned' })] });
  await page.goto('/my-work');
  const work = page.getByRole('region', { name: 'Waiting for you' });

  await expect(
    work.getByRole('link', { name: 'Revise and resubmit: Lobby floor stone' }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('on a phone the updates come below the work, right to left in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { work: WORK });
  await page.goto('/my-work');
  await switchToArabic(page);

  const work = page.getByRole('region', { name: 'بانتظاركم' });
  await expect(work.getByRole('heading', { level: 3 })).toHaveText([
    'متأخرة',
    'القادمة',
    'بلا موعد',
  ]);
  const updates = page.getByRole('region', { name: 'المستجدات' });
  const [first, second] = [await work.boundingBox(), await updates.boundingBox()];
  expect(second?.y).toBeGreaterThan((first?.y ?? 0) + (first?.height ?? 0));
  const overflow = await page.evaluate(() => document.body.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await seriousViolations(page)).toEqual([]);
});
