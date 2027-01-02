/** A suspended company writes nothing to the programme (RULINGS on the weekly plan, point d). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  people,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
} from './support/programme-app.js';

const ID = randomUUID();
const WRITES = [
  '',
  '/changes',
  '/owner',
  '/host-owner',
  '/versions',
  '/imports',
  `/imports/${ID}/apply`,
  '/commitments',
  `/commitments/${ID}/result`,
];

beforeAll(startProgrammeApp);
beforeAll(async () => {
  const created = await send(await signedIn('main'), BASE, { projectStart: '2027-01-04' });
  expect(created.statusCode).toBe(201);
});
afterAll(stopProgrammeApp);

const setStatus = (party: 'main' | 'consultant' | 'developer', status: string) =>
  run(`update participants set status = $2 where id = $1`, [people[party].participantId, status]);

describe.each(['main', 'consultant', 'developer'] as const)('a suspended %s', (party) => {
  it('writes_nothing_by_any_route', async () => {
    const before = await read(await signedIn('main'));
    const browser = await signedIn(party);
    await setStatus(party, 'suspended');
    try {
      const responses = [];
      for (const path of WRITES) {
        responses.push({ path, response: await send(browser, `${BASE}${path}`, {}) });
      }
      responses.push({
        path: 'delete commitment',
        response: await browser.csrf('DELETE', `${BASE}/commitments/${ID}`),
      });

      for (const { path, response } of responses) {
        expect([403, 404], `${path} ${response.body}`).toContain(response.statusCode);
      }
    } finally {
      await setStatus(party, 'active');
    }
    expect(await read(await signedIn('main'))).toEqual(before);
  });
});
