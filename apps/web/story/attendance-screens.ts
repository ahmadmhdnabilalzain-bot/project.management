import { expect, type Page } from '@playwright/test';

// The attendance screens in the running product (M10-6b): each party, both languages, a phone and a
// desktop. Called by the attendance walk once the day has its people.

const PROJECT_PAGES = '/projects/20000000-0000-4000-8000-000000000001/attendance';
const WIDTHS = [390, 1440] as const;
const LANGUAGES = ['en', 'ar'] as const;
const WORDS = {
  en: {
    today: 'Attendance today',
    onSite: 'On site now',
    muster: 'Emergency list',
    day: 'Late and absent',
    neverHeard: 'Never heard from',
    otherSilent: 'Silent gates of other companies: 1',
  },
  ar: {
    today: 'حضور اليوم',
    onSite: 'في الموقع الآن',
    muster: 'قائمة الطوارئ',
    day: 'المتأخرون والغائبون',
    neverHeard: 'لم يصل منها شيء قط',
    otherSilent: 'بوابات شركات أخرى لا تصل منها بيانات: 1',
  },
} as const;

/** `holder`: sees names. `other`: may list, holds nobody. `counts`: counts only. */
export type Reader = 'holder' | 'other' | 'counts';

async function opened(page: Page, path: string, heading: string): Promise<string> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('.motion-safe\\:animate-pulse')).toHaveCount(0);
  // Nothing is wider than the window.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, path).toBeLessThanOrEqual(0);
  return (await page.locator('main').innerText()).replace(/\u00a0/g, ' ');
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `../../.story/screens/attendance-${name}.png`, fullPage: true });
}

export async function walkScreens(
  page: Page,
  who: string,
  reader: Reader,
  names: readonly string[],
): Promise<void> {
  for (const language of LANGUAGES) {
    await page.evaluate((value) => {
      window.localStorage.setItem('pm.language', value);
    }, language);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const words = WORDS[language];
      const tag = `${who}-${language}-${String(width)}`;

      const today = await opened(page, PROJECT_PAGES, words.today);
      await expect(page.getByRole('table').first()).toBeVisible();
      // The words are also a headcount label: only the list has them as a heading.
      await expect(page.getByRole('heading', { name: words.onSite }), tag).toHaveCount(
        reader === 'counts' ? 0 : 1,
      );
      for (const name of names)
        expect(today.includes(name), `${tag} ${name}`).toBe(reader === 'holder');
      await shot(page, `${tag}-today`);

      const musterHeading = reader === 'counts' ? words.today : words.muster;
      const muster = await opened(page, `${PROJECT_PAGES}/muster`, musterHeading);
      for (const name of names)
        expect(muster.includes(name), `${tag} ${name}`).toBe(reader === 'holder');
      // The silent gate is named to the company that runs it, and only counted for another.
      expect(muster.includes('East gate'), tag).toBe(reader === 'holder');
      expect(muster.includes(words.neverHeard), tag).toBe(reader === 'holder');
      expect(muster.includes(words.otherSilent), tag).toBe(reader === 'other');
      await shot(page, `${tag}-muster`);

      await opened(page, `${PROJECT_PAGES}/day`, reader === 'counts' ? words.today : words.day);
      await shot(page, `${tag}-day`);
    }
  }
  await page.evaluate(() => {
    window.localStorage.removeItem('pm.language');
  });
}

const QUEUE = {
  en: {
    title: 'Entries to confirm',
    none: 'Nothing waits for you.',
    open: 'Confirm the entry of',
    send: 'Confirm',
  },
  ar: { title: 'قيود بانتظار التأكيد' },
} as const;

/** The queue in both languages and widths, then a second person confirms the entry. */
export async function walkQueue(typist: Page, second: Page, name: string): Promise<void> {
  const path = `${PROJECT_PAGES}/review`;
  for (const language of LANGUAGES) {
    await second.evaluate((value) => {
      window.localStorage.setItem('pm.language', value);
    }, language);
    for (const width of WIDTHS) {
      await second.setViewportSize({ width, height: 900 });
      const text = await opened(second, path, QUEUE[language].title);
      expect(text).toContain(name);
      await shot(second, `manager-${language}-${String(width)}-review`);
    }
  }
  await second.evaluate(() => {
    window.localStorage.removeItem('pm.language');
  });

  // The typist reads the queue and is offered no decision: their role does not confirm.
  const words = QUEUE.en;
  expect(await opened(typist, path, words.title)).toContain(name);
  await expect(typist.getByRole('button', { name: `${words.open} ${name}` })).toHaveCount(0);
  await shot(typist, 'timekeeper-en-review');

  await opened(second, path, words.title);
  await second.getByRole('button', { name: `${words.open} ${name}` }).click();
  const dialog = second.getByRole('dialog');
  await dialog.getByRole('button', { name: words.send }).click();
  await expect(dialog).toHaveCount(0);
  await expect(second.getByText(words.none)).toBeVisible();
}

const DEVICES = {
  en: {
    title: 'Gate devices',
    enrol: 'Register a device',
    name: 'Name',
    kind: 'Kind',
    location: 'Where it stands',
    register: 'Register',
    secret: 'The secret is not shown again.',
    close: 'Close',
    approve: 'Approve',
    working: 'Working',
  },
  ar: { title: 'أجهزة البوابات' },
} as const;

/** One person registers a gate on screen, another approves it; whoever may not is sent back. */
export async function walkDevices(enroller: Page, approver: Page, refused: Page): Promise<void> {
  const path = `${PROJECT_PAGES}/devices`;
  const words = DEVICES.en;
  const added = 'Loading gate';
  await opened(enroller, path, words.title);
  await enroller.getByRole('button', { name: words.enrol }).click();
  const dialog = enroller.getByRole('dialog');
  await dialog.getByLabel(words.name).fill(added);
  await dialog.getByLabel(words.kind).selectOption('turnstile');
  await dialog.getByLabel(words.location).selectOption({ index: 1 });
  await dialog.getByRole('button', { name: words.register }).click();
  await expect(dialog).toContainText(words.secret);
  await dialog.getByRole('button', { name: words.close }).last().click();
  await expect(enroller.getByRole('dialog')).toHaveCount(0);

  await opened(approver, path, words.title);
  await approver.getByRole('button', { name: `${words.approve} ${added}` }).click();
  await approver.getByRole('dialog').getByRole('button', { name: words.approve }).click();
  await expect(approver.getByRole('dialog')).toHaveCount(0);
  const row = approver.getByRole('listitem').filter({ hasText: added });
  await expect(row).toContainText(words.working);

  for (const language of LANGUAGES) {
    await enroller.evaluate((value) => {
      window.localStorage.setItem('pm.language', value);
    }, language);
    for (const width of WIDTHS) {
      await enroller.setViewportSize({ width, height: 900 });
      expect(await opened(enroller, path, DEVICES[language].title)).toContain(added);
      await shot(enroller, `security-${language}-${String(width)}-devices`);
    }
  }
  await enroller.evaluate(() => {
    window.localStorage.removeItem('pm.language');
  });

  await refused.goto(path);
  await expect(refused).toHaveURL(/\/attendance$/);
}
