/** Invited companies at their own routes, signed in through real sessions. */
import { expect } from 'vitest';
import { Browser } from './auth-session-harness.js';
import { seatsOn } from './seats.js';
import { issuedTender } from './tender-package.js';
import {
  provisionTenderWorld,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './tender-world.js';

export interface BidWords {
  /** Fils a unit for the one line of the bill; without it the line is left out. */
  readonly rate?: string;
  readonly method?: string;
  readonly keyPeople?: string;
  readonly qualification?: string;
  readonly itemId?: string;
}

export interface Bidders extends TenderWorld {
  readonly tenderId: string;
  readonly gulf: Competitor;
  readonly desert: Competitor;
  readonly gulfColleague: Competitor;
  readonly uninvited: Competitor;
  /** The id of the one line of the tender's bill. */
  lineId(): Promise<string>;
  /** Changes an issued tender behind the back of its immutability triggers. */
  alter(statement: string): Promise<void>;
  logs(): string;
}

export type Competitor = ReturnType<typeof competitor>;

function competitor(
  browser: Browser,
  orgId: string,
  userId: string,
  lineId: () => Promise<string>,
) {
  const url = (tenderId: string, part: string) => `${tendersUrl()}/${tenderId}/${part}`;
  return {
    orgId,
    userId,
    browser,
    acknowledge: async (tenderId: string) => {
      const answer = await browser.csrf('POST', url(tenderId, 'invitation/acknowledge'));
      expect(answer.statusCode, answer.body).toBe(200);
    },
    read: (tenderId: string) => browser.request('GET', url(tenderId, 'bid')),
    save: async (tenderId: string, version: number, words: BidWords) =>
      browser.request('PUT', url(tenderId, 'bid/draft'), writeHeaders(), undefined, {
        version,
        technical: {
          ...(words.method === undefined ? {} : { methodStatement: words.method }),
          ...(words.keyPeople === undefined ? {} : { keyPeople: words.keyPeople }),
        },
        commercial: {
          qualifications: words.qualification === undefined ? [] : [words.qualification],
          lines:
            words.rate === undefined
              ? []
              : [{ itemId: words.itemId ?? (await lineId()), unitRateMinor: words.rate }],
        },
      }),
    submit: (tenderId: string, version: number) =>
      browser.request('POST', url(tenderId, 'bid/submit'), writeHeaders(), undefined, { version }),
    withdraw: (tenderId: string) => browser.csrf('POST', url(tenderId, 'bid/withdraw')),
  };
}

/** One issued tender with two invited companies, and the people who try its bids. */
export async function bidders(): Promise<Bidders> {
  // Bids are sealed, so this application needs a key provider.
  const world = await provisionTenderWorld('design', {
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 7).toString('base64'),
  });
  const run = (text: string, values?: unknown[]) => world.run(text, values);
  const people = seatsOn(run, TENANT);
  let tenderId = '';
  const lineId = async () => {
    const [row] = await world.run<{ id: string }>(
      `select id from tender_boq_items where tender_id = $1`,
      [tenderId],
    );
    return row?.id ?? '';
  };
  const seated = async (orgId: string, role: string) => {
    const person = await people.guest(orgId);
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [person.userId, role],
    );
    const browser = new Browser(world.app);
    await browser.signIn(person.subject);
    return competitor(browser, orgId, person.userId, lineId);
  };
  const gulfOrg = await people.organisation('Gulf Builders');
  const desertOrg = await people.organisation('Desert Contracting');
  const gulf = await seated(gulfOrg, 'organisation_admin');
  const desert = await seated(desertOrg, 'organisation_admin');
  const gulfColleague = await seated(gulfOrg, 'hr_officer');
  const uninvited = await seated(await people.organisation('Coast Works'), 'organisation_admin');
  tenderId = await issuedTender(world).issued([gulfOrg, desertOrg]);
  return {
    ...world,
    tenderId,
    gulf,
    desert,
    gulfColleague,
    uninvited,
    lineId,
    alter: async (statement: string) => {
      const client = await world.fixture.adminPool.connect();
      try {
        await client.query('begin');
        await client.query('set local session_replication_role = replica');
        await client.query(statement, [tenderId]);
        await client.query('commit');
      } finally {
        client.release();
      }
    },
    logs: () => world.logLines.join('\n'),
  };
}
