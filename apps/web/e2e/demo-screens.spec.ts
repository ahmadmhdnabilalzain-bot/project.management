import { expect, test, type Page } from '@playwright/test';
import { ROWS } from './drawing-data';
import { fakeServer, PROJECT, update, workItem } from './support';

// The demo on a phone, on a tablet and on a small screen. The showcase exists only in the demo build, so these run against a second
// dev server with that profile (playwright.config.ts). Synthetic data only.

const DEMO_URL = 'http://127.0.0.1:5174';
const WIDTH = 390;
const project = `/projects/${PROJECT.projectId}`;
const PERMISSIONS = ['wir:view', 'drawing:view', 'submittal:view'];

test.use({
  baseURL: DEMO_URL,
  viewport: { width: WIDTH, height: 844 },
  hasTouch: true,
  isMobile: true,
});

async function open(
  page: Page,
  path: string,
  options: Parameters<typeof fakeServer>[1] = {},
): Promise<void> {
  await fakeServer(page, { signedIn: true, permissions: PERMISSIONS, ...options });
  await page.goto(path);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
}

/** How far the page is wider than the screen, and what sticks out, for the failure message. */
async function sideways(page: Page): Promise<string> {
  return page.evaluate((width) => {
    const over = document.documentElement.scrollWidth - width;
    if (over <= 0) return '';
    const out = [...document.querySelectorAll<HTMLElement>('main *')].find(
      (element) => element.getBoundingClientRect().right > width + 1,
    );
    return `${String(over)}px: ${out?.textContent.slice(0, 60) ?? 'unknown'}`;
  }, WIDTH);
}

/** Every page of every area, read from the app's own list, so that a new one is walked too. */
async function areaPages(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const source = '/src/features/showcase/areas.ts';
    const { AREAS } = (await import(/* @vite-ignore */ source)) as {
      AREAS: readonly { id: string; pages: readonly { slug: string }[] }[];
    };
    return AREAS.flatMap((area) => area.pages.map((entry) => `${area.id}/${entry.slug}`));
  });
}

/** Moves to pages inside the app, without loading it again, and waits until each has arrived. */
function walker(page: Page): (path: string) => Promise<void> {
  // A page's code, its data and its pictures are requests of their own, one after another.
  const pending = new Set<unknown>();
  page.on('request', (request) => pending.add(request));
  page.on('requestfinished', (request) => pending.delete(request));
  page.on('requestfailed', (request) => pending.delete(request));
  return async (path) => {
    await page.evaluate((to) => {
      window.history.pushState({}, '', to);
    }, path);
    let last = '';
    let quiet = 0;
    await expect
      .poll(
        async () => {
          const now = await page.evaluate(() => {
            const main = document.querySelector('main');
            const loading = main?.querySelector('[role="status"].sr-only, .animate-pulse');
            if (loading || !main?.querySelector('h1')) return '';
            return `${String(main.innerHTML.length)}:${String(document.documentElement.scrollWidth)}`;
          });
          quiet = now !== '' && now === last && pending.size === 0 ? quiet + 1 : 0;
          last = now;
          return quiet;
        },
        { intervals: [100], timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(3);
  };
}

test('no page of any area slides sideways on a phone, in either language', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, project);
  const paths = [
    project,
    '/my-work',
    `${project}/document-control`,
    `${project}/document-control/submittals`,
    ...(await areaPages(page)).map((slug) => `${project}/preview/${slug}`),
  ];
  expect(paths.length).toBeGreaterThan(40);

  const visit = walker(page);
  const wide: string[] = [];
  let language: 'en' | 'ar' = 'en';
  for (const path of paths) {
    await visit(path);
    // Both languages on each page, so that a page is opened once.
    for (let pass = 0; pass < 2; pass += 1) {
      if (pass === 1) {
        language = language === 'en' ? 'ar' : 'en';
        await page
          .getByRole('button', {
            name: language === 'ar' ? 'Switch language to العربية' : 'تغيير اللغة إلى English',
          })
          .click();
        await expect(page.locator('html')).toHaveAttribute('lang', language);
        await visit(path);
      }
      const found = await sideways(page);
      if (found) wide.push(`${language} ${path.replace(project, '')} ${found}`);
    }
  }
  expect(wide).toEqual([]);
});

const FEED = [update(2, 'A step is waiting for you'), update(1, 'A blocker is waiting')];
const WORK = Array.from({ length: 12 }, (_, index) => workItem(index + 1, null));

for (const size of [
  { name: 'a phone', width: WIDTH, height: 844 },
  { name: 'a PC', width: 1440, height: 800 },
]) {
  test(`the bell opens My work at the updates on ${size.name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, project, { updates: FEED, work: WORK });
    // What waits arrives after the address, as on a real server: the updates move down then.
    await page.route('**/api/v1/me/work-items*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fallback();
    });

    await page.getByRole('link', { name: 'Updates, 2 unread' }).click();
    const heading = page.getByRole('heading', { level: 2, name: 'Updates' });
    await expect(heading).toBeFocused();
    await expect(page.getByRole('main').getByRole('listitem').nth(11)).toBeAttached();
    await expect(heading).toBeInViewport({ ratio: 1 });
  });
}

test('the bell leads back to the updates from further down My work', async ({ page }) => {
  await open(page, '/my-work', { updates: FEED, work: WORK });
  await expect(page.getByRole('list', { name: 'Updates' })).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });

  await page.getByRole('link', { name: 'Updates, 2 unread' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Updates' })).toBeInViewport({
    ratio: 1,
  });
});

const LONG_NAME = { ...PROJECT, name: 'Larkspur Heights Tower', code: 'LH' };

test('a project name with no room is shown as the project code', async ({ page }) => {
  await open(page, `/projects/${LONG_NAME.projectId}`, { projects: [LONG_NAME] });
  const switcher = page.getByRole('button', { name: 'Switch project' });

  await expect(switcher.getByText('LH', { exact: true })).toBeVisible();
  await expect(switcher.getByText(LONG_NAME.name)).toBeHidden();
  expect(await sideways(page)).toBe('');

  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(switcher.getByText(LONG_NAME.name)).toBeVisible();
  await expect(switcher.getByText('LH', { exact: true })).toHaveCount(0);
});

/** Scrolls far down, then says where the search box is on the screen. */
async function searchAfterScrolling(page: Page): Promise<number> {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  const box = await page.getByRole('searchbox').boundingBox();
  return box?.y ?? -1;
}

test('the search and the filters of a long register stay at the top', async ({ page }) => {
  await open(page, `${project}/preview/materials/register`);
  await expect(page.getByRole('list').last()).toBeVisible();

  const y = await searchAfterScrolling(page);
  // Under the demo banner, which stays at the top too.
  expect(y).toBeGreaterThanOrEqual(32);
  expect(y).toBeLessThan(100);
  const filters = page.getByRole('button', { name: /^Filters/ });
  await expect(filters).toBeInViewport({ ratio: 1 });
  await filters.click();
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Status' })
    .selectOption({ index: 1 });
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
});

test('the search of the drawing register stays at the top', async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 460 });
  await fakeServer(page, { signedIn: true, permissions: PERMISSIONS });
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${PROJECT.projectId}/drawings`,
    (route) => route.fulfill({ json: { data: ROWS, page: { limit: 50, nextCursor: null } } }),
  );
  await page.goto(`${project}/document-control`);
  await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible();

  const y = await searchAfterScrolling(page);
  expect(y).toBeGreaterThanOrEqual(32);
  expect(y).toBeLessThan(100);
});

/** Every leading figure that leaves its own column, or stands closer than 12 px to the next. */
async function touching(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const tiles = [...document.querySelectorAll('main dl')]
      .map((tile) => {
        const value = tile.querySelector<HTMLElement>('dd > span.tabular-nums');
        return value ? { tile: tile.getBoundingClientRect(), value } : undefined;
      })
      .filter((entry) => entry !== undefined);
    const boxes = tiles.map(({ value }) => {
      const range = document.createRange();
      range.selectNodeContents(value);
      return { text: value.textContent, ink: range.getBoundingClientRect() };
    });
    const out = boxes.flatMap(({ text, ink }, index) => {
      const own = tiles[index]?.tile;
      return own && (ink.right > own.right + 1 || ink.left < own.left - 1) ? [text] : [];
    });
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const sameRow = a.ink.top < b.ink.bottom && b.ink.top < a.ink.bottom;
        const gap = Math.max(a.ink.left, b.ink.left) - Math.min(a.ink.right, b.ink.right);
        if (sameRow && gap < 12) out.push(`${a.text} | ${b.text}`);
      }
    }
    return out;
  });
}

test.describe('on a tablet held sideways and a small screen', () => {
  test.use({ viewport: { width: 1100, height: 820 }, hasTouch: false, isMobile: false });

  for (const party of ['main_contractor', 'developer'] as const) {
    test(`no big figure touches its neighbour (${party})`, async ({ page }) => {
      test.setTimeout(180_000);
      await open(page, project, { projects: [{ ...PROJECT, partyType: party }] });
      // What the developer sees differently is money; the contractor walks everything.
      const paths = (await areaPages(page))
        .filter((slug) => party === 'main_contractor' || slug.startsWith('money/'))
        .map((slug) => `${project}/preview/${slug}`);
      const visit = walker(page);
      const found: string[] = [];
      let language: 'en' | 'ar' = 'en';
      for (const path of paths) {
        await visit(path);
        for (let pass = 0; pass < 2; pass += 1) {
          if (pass === 1) {
            language = language === 'en' ? 'ar' : 'en';
            await page
              .getByRole('button', {
                name: language === 'ar' ? 'Switch language to العربية' : /English$/,
              })
              .click();
            await expect(page.locator('html')).toHaveAttribute('lang', language);
            await visit(path);
          }
          for (const width of [1024, 1100, 1180]) {
            await page.setViewportSize({ width, height: 820 });
            const here = await touching(page);
            if (here.length > 0) {
              found.push(
                `${String(width)} ${language} ${path.replace(project, '')}: ${here.join('; ')}`,
              );
            }
          }
        }
      }
      expect(found).toEqual([]);
    });
  }
});
