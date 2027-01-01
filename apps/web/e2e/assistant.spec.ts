import { expect, test, type Page } from '@playwright/test';
import type { AssistantTurnResponse } from '@pm/contracts';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The assistant's panel over a fake API with a synthetic answer. With SCREENSHOT_DIR set, the same
// run also writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const WIDTHS = [390, 1440] as const;

const ANSWER: AssistantTurnResponse = {
  turnId: id('07011'),
  conversationId: id('0c001'),
  question: 'Which blockers are open?',
  askedAt: '2027-01-01T08:00:00.000Z',
  status: 'done',
  answer: {
    asOf: '2027-01-01T08:00:00.000Z',
    parts: [
      {
        kind: 'records',
        records: [
          {
            recordType: 'blocker',
            recordId: id('0b10c'),
            ref: 'BLK-MT1-0001',
            title: 'Ceiling framing of the level 7 corridor is not ready for services',
            status: 'open',
            facts: [{ label: { en: 'Needed by', ar: 'مطلوب بحلول' }, value: '2027-02-01' }],
            path: `/projects/${PROJECT.projectId}/blockers/${id('0b10c')}`,
          },
        ],
      },
    ],
  },
};

async function serve(page: Page) {
  await fakeServer(page, { signedIn: true, permissions: ['ai_assistant:use'] });
  await page.route(
    // By path from its start: the dev server's own modules live under `/src/features/assistant/`.
    (url) => url.pathname.startsWith('/api/') && url.pathname.includes('/assistant/'),
    (route) => {
      const status = route.request().method() === 'GET';
      return route.fulfill({
        status: status ? 200 : 201,
        json: status ? { available: true, reason: 'ok', retentionDays: 30 } : ANSWER,
      });
    },
  );
}

for (const width of WIDTHS) {
  test(`asks and reads the answer at ${width} px, in English and in Arabic`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await serve(page);
    await page.goto(`/projects/${PROJECT.projectId}`);
    const launcher = page.getByRole('button', { name: 'Assistant', exact: true });

    // With the keyboard alone: open, type, ask.
    await launcher.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused();
    await page.keyboard.type('Which blockers are open?');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('link', { name: /BLK-MT1-0001/ })).toBeVisible();

    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/assistant-en-${width}.png` });

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0);
    await expect(launcher).toBeFocused();

    await switchToArabic(page);
    await page.getByRole('button', { name: 'المساعد', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'المساعد' })).toBeVisible();
    await expect(page.getByRole('link', { name: /BLK-MT1-0001/ })).toBeVisible();

    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/assistant-ar-${width}.png` });
  });
}

test('on a phone, following a record shows its page, and the panel comes back with the answer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await page.goto(`/projects/${PROJECT.projectId}`);
  const launcher = page.getByRole('button', { name: 'Assistant', exact: true });
  await launcher.click();
  await page.getByRole('textbox', { name: 'Your question' }).fill('Which blockers are open?');
  await page.keyboard.press('Enter');

  await page.getByRole('link', { name: /BLK-MT1-0001/ }).click();

  await expect(page).toHaveURL(/\/blockers\//);
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0);
  await launcher.click();
  await expect(page.getByRole('link', { name: /BLK-MT1-0001/ })).toBeVisible();
});
