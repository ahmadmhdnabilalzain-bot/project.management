/** The API of the blocker browser tests: faked at the edge of the network, which they cut. */
import type { Page } from '@playwright/test';
import { fakeServer } from './support';

export const ACTIVITY = '0190c7a1-0000-7000-8000-0000000000a1';
export const PLACE = '0190c7a1-0000-7000-8000-0000000000b1';
export const ORGANISATION = '0190c7a1-0000-7000-8000-00000000000a';
export const HOLDER = '0190c7a1-0000-7000-8000-0000000000c1';

export interface Fake {
  isDown: boolean;
  refuseWith: string | null;
  /** A foreman limited to some places: the form then asks for one. */
  isPlaceRequired: boolean;
  readonly writers: (string | undefined)[];
  readonly raised: Record<string, unknown>[];
}

export async function server(page: Page, fake: Fake, userId = 'one') {
  await fakeServer(page, {
    signedIn: true,
    // A foreman's: they raise and read no register, so a sent blocker leaves them on the form.
    permissions: ['blocker:create', 'attachment:add'],
  });
  const down = () => fake.isDown;
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      if (down()) return route.abort('internetdisconnected');
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (path === '/auth/draft-key') {
        return route.fulfill({
          json: { owner: `${userId}:gulf`, key: Buffer.alloc(32, userId).toString('base64') },
        });
      }
      if (path.endsWith('/blocker-choices')) {
        return route.fulfill({
          json: {
            me: {
              organisationId: ORGANISATION,
              placeRequired: fake.isPlaceRequired,
              oversees: false,
              canRaise: true,
            },
            companies: [
              {
                organisationId: ORGANISATION,
                nameEn: 'Gulf Build',
                nameAr: null,
                canBeNamed: true,
              },
              { organisationId: HOLDER, nameEn: 'Falcon Steel', nameAr: null, canBeNamed: true },
            ],
            locations: [
              {
                id: PLACE,
                parentId: null,
                code: 'T1-L02',
                nameEn: 'Level two',
                nameAr: null,
                canRaise: true,
              },
            ],
            activities: [{ id: ACTIVITY, code: 'A100', nameEn: 'Ground slab', nameAr: null }],
            disciplines: [],
            truncated: false,
          },
        });
      }
      if (path.endsWith('/blockers') && route.request().method() === 'POST') {
        if (fake.refuseWith !== null) {
          return route.fulfill({
            status: 422,
            contentType: 'application/problem+json',
            json: {
              type: 'about:blank',
              title: 'Refused',
              status: 422,
              code: fake.refuseWith,
              requestId: 'req-e2e',
            },
          });
        }
        fake.writers.push(route.request().headers()['x-pm-acting-as']);
        fake.raised.push(route.request().postDataJSON() as Record<string, unknown>);
        return route.fulfill({
          status: 201,
          json: { blockerId: ACTIVITY, ref: 'BLK-1', created: true },
        });
      }
      return route.fallback();
    },
  );
}

export const newFake = (): Fake => ({
  isDown: false,
  refuseWith: null,
  isPlaceRequired: false,
  writers: [],
  raised: [],
});
