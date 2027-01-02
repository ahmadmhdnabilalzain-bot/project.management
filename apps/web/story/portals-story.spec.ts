import { expect, test, type Browser, type Page } from '@playwright/test';

// The three portals on the real stack (L-061): the party first, then the identity provider's form.
// Real sign-ins, API and database; the people are those of infra/story/contracts-seed.sql.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const SHOTS = process.env['SCREENSHOT_DIR'];
const PROJECT = '/projects/20000000-0000-4000-8000-000000000002';
const PROJECT_NAME = 'Creek Tower';

const WORDS = {
  en: {
    title: 'Who are you signing in as?',
    client: 'Client',
    consultant: 'Consultant',
    contractor: 'Main contractor',
    wrong: (picked: string, own: string) =>
      `You picked the ${picked} portal. Your account belongs to the ${own} portal`,
    direction: 'ltr',
  },
  ar: {
    title: 'بأي صفة تسجّلون الدخول؟',
    client: 'المالك',
    consultant: 'الاستشاري',
    contractor: 'المقاول الرئيسي',
    wrong: (picked: string, own: string) => `اخترتم بوابة ${picked}، لكن حسابكم يتبع بوابة ${own}`,
    direction: 'rtl',
  },
} as const;

type Language = keyof typeof WORDS;
type Portal = 'client' | 'consultant' | 'contractor';
const PEOPLE: Readonly<Record<Portal, string>> = {
  client: 'contracts.client',
  consultant: 'contracts.consultant',
  contractor: 'contracts.main',
};
const PORTALS = Object.keys(PEOPLE) as Portal[];
const WIDTHS = [390, 1440] as const;

const picture = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function givePassword(page: Page, person: string) {
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(person);
  const field = page.locator('#password');
  try {
    await field.fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(field).toBeHidden();
  } catch {
    // The report of a failure prints what a call was given and what a field holds.
    await field.fill('').catch(() => undefined);
    throw new Error(`The identity provider did not sign ${person} in.`);
  }
}

/** A new browser with the language already chosen, on the sign-in page, asking for a page. */
async function visit(browser: Browser, language: Language, width: number, asked: string) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await page.goto('/sign-in');
  if (language === 'ar') {
    await page.getByRole('button', { name: /Switch language to/ }).click();
    // Arabic loads on demand: the choice is kept once it has been applied.
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  }
  await page.goto(asked);
  const words = WORDS[language];
  await expect(page.getByRole('heading', { level: 1, name: words.title })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', words.direction);
  return page;
}

const pick = (page: Page, language: Language, portal: Portal) =>
  page.getByRole('button', { name: WORDS[language][portal], exact: true }).click();

const fitsTheWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const language of ['en', 'ar'] as const) {
  for (const width of WIDTHS) {
    for (const portal of PORTALS) {
      test(`${portal} signs in, ${language} at ${String(width)}px`, async ({ browser }) => {
        const page = await visit(browser, language, width, '/');
        expect(await fitsTheWidth(page)).toBe(true);
        if (portal === 'client')
          await picture(page, `portals-sign-in-${language}-${String(width)}`);

        await pick(page, language, portal);
        await givePassword(page, PEOPLE[portal]);

        // Their own project, their own portal, and nothing to correct.
        await expect(page).toHaveURL(new RegExp(`${PROJECT}$`));
        await expect(page.getByRole('heading', { level: 1, name: PROJECT_NAME })).toBeVisible();
        await expect(page.getByText(WORDS[language].wrong('', '').slice(0, 10))).toHaveCount(0);
        expect(await fitsTheWidth(page)).toBe(true);
        await picture(page, `portals-home-${portal}-${language}-${String(width)}`);
        await page.context().close();
      });
    }

    test(`a wrong pick is said and changes nothing, ${language} at ${String(width)}px`, async ({
      browser,
    }) => {
      const words = WORDS[language];
      const page = await visit(browser, language, width, '/');
      await pick(page, language, 'client');
      await givePassword(page, PEOPLE.contractor);

      await expect(page.getByRole('status').first()).toContainText(
        words.wrong(words.client, words.contractor),
      );
      await expect(page.getByRole('heading', { level: 1, name: PROJECT_NAME })).toBeVisible();
      expect(await fitsTheWidth(page)).toBe(true);
      await picture(page, `portals-wrong-${language}-${String(width)}`);
      await page.context().close();
    });
  }
}

test('without a session nothing of the project is told, and the page asked for follows', async ({
  browser,
}) => {
  const asked = `${PROJECT}/contracts`;
  const page = await visit(browser, 'en', 1440, asked);
  await expect(page.getByText(PROJECT_NAME)).toHaveCount(0);
  expect((await page.request.get('/api/auth/projects')).status()).toBe(401);

  await pick(page, 'en', 'consultant');
  await givePassword(page, PEOPLE.consultant);

  await expect(page).toHaveURL(asked);
  await expect(page.getByRole('heading', { level: 1, name: 'Contracts' })).toBeVisible();
  await page.context().close();
});

test('the pick never reaches the server, and a server told of one answers the same', async ({
  browser,
}) => {
  const page = await visit(browser, 'en', 1440, '/');
  const sent: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) {
      sent.push(
        `${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`,
      );
    }
  });
  await pick(page, 'en', 'client');
  await givePassword(page, PEOPLE.contractor);
  await expect(page.getByRole('heading', { level: 1, name: PROJECT_NAME })).toBeVisible();

  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((line) => /portal/i.test(line))).toEqual([]);

  for (const url of ['/api/auth/projects', `/api/auth/projects${PROJECT.slice(9)}`]) {
    const plain = await page.request.get(url);
    const told = await page.request.get(`${url}?portal=client`, {
      headers: { 'x-pm-portal': 'client' },
    });
    expect(plain.status()).toBe(200);
    expect(await told.text()).toBe(await plain.text());
  }
  await page.context().close();
});
