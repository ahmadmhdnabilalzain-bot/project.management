import { expect, test } from '@playwright/test';
import { serveDashboard } from './dashboard-data';
import { outsideTheViewport, PROJECT, seriousViolations, signIn, switchToArabic } from './support';

const PERMISSIONS = { permissions: ['dashboard:view'] };
const PATH = `/projects/${PROJECT.projectId}/dashboard`;

test('the dashboard is reached from the menu and leads to a record by keyboard', async ({
  page,
}) => {
  await signIn(page, PERMISSIONS);
  await serveDashboard(page);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await expect(page).toHaveURL(new RegExp(`${PATH}$`));

  const mine = page.getByRole('region', { name: 'My Work' });
  const court = page.getByRole('region', { name: 'Ball in court' });
  await expect(court.getByText('Chilled water pipe supports')).toBeVisible();
  await expect(court.getByText(/With Gulf Design Consultants/)).toBeVisible();
  const [left, right] = [await mine.boundingBox(), await court.boundingBox()];
  expect(right?.x).toBeGreaterThan((left?.x ?? 0) + (left?.width ?? 0));
  // A widget that is not built is not on the page.
  await expect(page.getByText('Authority approvals')).toHaveCount(0);
  const blocked = page.getByRole('region', { name: 'Blocking issues' });
  await expect(blocked.getByText(/Keystone .* is holding up Ironbark/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Payment claim status' })).toContainText(
    '12 days late',
  );
  await expect(page.getByRole('region', { name: 'Meetings and actions' })).toContainText(
    'Weekly progress',
  );
  const drawings = page.getByRole('region', { name: 'Drawing register status' });
  await expect(drawings.getByText('1,284')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  await mine.getByRole('link', { name: 'Review: Lobby floor stone' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/document-control\/submittals\//);
});

test('on a phone, in Arabic, the cards stand one under the other and nothing is cut off', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, PERMISSIONS);
  await serveDashboard(page);
  await page.goto(PATH);
  await switchToArabic(page);

  const mine = page.getByRole('region', { name: 'أعمالي' });
  const court = page.getByRole('region', { name: 'الطرف المسؤول عن الإجراء التالي' });
  await expect(court.getByText('Chilled water pipe supports')).toBeVisible();
  await expect(page.getByRole('region', { name: 'طلبات المعلومات المفتوحة' })).toContainText('7');
  const [first, second] = [await mine.boundingBox(), await court.boundingBox()];
  expect(second?.y).toBeGreaterThan((first?.y ?? 0) + (first?.height ?? 0));
  expect(await outsideTheViewport(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
});
