import { expect, test, type Page } from '@playwright/test';
import {
  ACTION_ID,
  MEETING_ID,
  newMeeting,
  serveMinutes,
  type Meeting,
  type Side,
} from './minutes-server';
import { outsideTheViewport, PROJECT, seriousViolations } from './support';

// The Tuesday example (L-083): in the weekly meeting the consultant tells the main contractor to do
// something and will check it next Tuesday; it appears as a task; on that day it is not done and is
// flagged. The client then reads the minutes. With SCREENSHOT_DIR set, the run writes pictures.

const project = `/projects/${PROJECT.projectId}`;
const TASK = 'Survey the facade embeds';

const words = {
  en: {
    add: 'Add an action',
    said: /What was said or asked/,
    company: /Company asked/,
    due: /Done by/,
    issue: 'Issue for comment',
    actions: 'Meeting actions',
    flag: 'Flag as not done',
    note: /Note/,
    flagged: 'Flagged as not done',
    read: 'Read the minutes',
  },
  ar: {
    add: 'إضافة إجراء',
    said: /ما قيل أو طُلب/,
    company: /الشركة المطلوب منها/,
    due: /يُنجز بحلول/,
    issue: 'إصدار للتعليق',
    actions: 'إجراءات الاجتماعات',
    flag: 'الإشارة إلى أنه لم يُنجز',
    note: /ملاحظة/,
    flagged: 'أُشير إلى أنه لم يُنجز',
    read: 'قراءة المحضر',
  },
} as const;

/** What is checked of every screen of the walk, and its picture. */
async function look(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  expect(await seriousViolations(page)).toEqual([]);
  expect(await outsideTheViewport(page)).toEqual([]);
  const directory = process.env['SCREENSHOT_DIR'];
  if (directory) await page.screenshot({ path: `${directory}/${name}.png`, fullPage: true });
}

async function signInAs(page: Page, meeting: Meeting, side: Side, day: string) {
  // The page of the person before is left first, so that none of its requests are cut off.
  await page.goto('about:blank');
  await serveMinutes(page, meeting, side);
  await page.clock.setFixedTime(`${day}T06:00:00.000Z`);
}

for (const { language, width, height } of [
  { language: 'en', width: 1440, height: 900 },
  { language: 'ar', width: 390, height: 844 },
] as const) {
  test(`the Tuesday example in ${language} at ${String(width)} px`, async ({ page }) => {
    const text = words[language];
    const meeting = newMeeting();
    const shot = (name: string) => look(page, `${name}-${language}`);
    await page.setViewportSize({ width, height });
    await page.addInitScript((value) => {
      window.localStorage.setItem('pm.language', value);
    }, language);

    // Tuesday 5 January: the consultant writes what was asked and issues it.
    await signInAs(page, meeting, 'consultant', '2027-01-05');
    await page.goto(`${project}/meetings/${MEETING_ID}/minutes`);
    await page.getByRole('button', { name: text.add }).click();
    await page.getByRole('textbox', { name: text.said }).fill(TASK);
    await page.getByRole('combobox', { name: text.company }).selectOption({ index: 1 });
    await page.getByLabel(text.due).fill('2027-01-12');
    await shot('minutes-draft');
    await page.getByRole('button', { name: text.issue }).click();
    await page.getByRole('dialog').getByRole('button', { name: text.issue }).click();
    await expect(page.getByRole('link', { name: TASK })).toBeVisible();
    await shot('minutes-issued');

    // The main contractor finds it among the actions it was given.
    await signInAs(page, meeting, 'contractor', '2027-01-06');
    await page.goto(`${project}/meeting-actions`);
    await expect(page.getByRole('heading', { level: 1, name: text.actions })).toBeVisible();
    await shot('actions-contractor');
    await page.getByRole('link', { name: TASK }).click();
    await expect(page).toHaveURL(new RegExp(`meeting-actions/${ACTION_ID}$`));

    // Tuesday 12 January: the consultant checks, it is not done.
    await signInAs(page, meeting, 'consultant', '2027-01-12');
    await page.goto(`${project}/meeting-actions/${ACTION_ID}`);
    await page.getByRole('button', { name: text.flag }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: text.note }).fill('Not done');
    await page.getByRole('dialog').getByRole('button', { name: text.flag }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText(text.flagged).first()).toBeVisible();
    await shot('action-flagged');

    // The client finds the latest minutes on the meetings page.
    await signInAs(page, meeting, 'client', '2027-01-13');
    await page.goto(`${project}/meetings`);
    await page.getByRole('link', { name: text.read }).click();
    await expect(page.getByRole('link', { name: TASK })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
    await shot('minutes-client');
  });
}
