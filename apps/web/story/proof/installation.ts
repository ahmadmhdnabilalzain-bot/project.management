import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

// The installation under proof, as its people and its operator reach it. Nothing here writes to
// the database: every change is an invitation, a route with a real session, or an operator command
// of the runbooks.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';

/** An operator command of `scripts/proof/run.py`, from the root of the repository. */
export function operator(...args: readonly string[]): string {
  return execFileSync('python3', ['scripts/proof/run.py', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

async function signInAtTheProvider(page: Page, signIn: string) {
  await page.locator('#username').fill(signIn);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/api') && url.port === '10443');
  await page.waitForLoadState('networkidle');
}

/** Opens an invitation link, accepts it and signs in, as the invited person does. */
export async function accept(browser: Browser, signIn: string, link: string): Promise<Person> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await page.getByRole('button', { name: /accept/i }).click();
  await signInAtTheProvider(page, signIn);
  return new Person(signIn, context, page);
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly etag: string | null;
}

/** A signed-in person who calls the product's routes from inside its own page. */
export class Person {
  constructor(
    readonly signIn: string,
    private readonly context: BrowserContext,
    private readonly page: Page,
  ) {}

  async call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Answer> {
    return this.page.evaluate(
      async (request) => {
        const sent: Record<string, string> = { Accept: 'application/json', ...request.headers };
        if (request.method !== 'GET') {
          sent['X-PM-CSRF'] = '1';
          sent['Idempotency-Key'] = `"${crypto.randomUUID()}"`;
        }
        if (request.body !== undefined) sent['Content-Type'] = 'application/json';
        const response = await fetch(`/api${request.path}`, {
          method: request.method,
          headers: sent,
          body: request.body === undefined ? null : JSON.stringify(request.body),
          credentials: 'same-origin',
        });
        const text = await response.text();
        return {
          status: response.status,
          body: text === '' ? null : (JSON.parse(text) as unknown),
          etag: response.headers.get('etag'),
        };
      },
      { method, path, body, headers },
    );
  }

  /** A call that has to succeed; the failure names the route and what the product answered. */
  async must<Body>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ): Promise<Body> {
    const answer = await this.call(method, path, body, headers);
    expect(
      answer.status,
      `${this.signIn} ${method} ${path}: ${JSON.stringify(answer.body)}`,
    ).toBeLessThan(300);
    return answer.body as Body;
  }

  async leave() {
    await this.context.close();
  }
}
