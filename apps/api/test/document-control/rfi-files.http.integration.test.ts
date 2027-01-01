/** Who may put a file on a request for information and who may see it (M02-9a). */
import type { RfiDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { call, startStory, stopStory, type Person } from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

async function draft(): Promise<string> {
  const response = await call('engineer', 'POST', '/rfis', {
    body: {
      subject: 'Slab penetration sizes',
      question: 'Are the sizes on the sketch acceptable?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RfiDetail>().id;
}

const attach = (who: Person, recordId: string) =>
  call(who, 'POST', '/attachments', {
    body: {
      recordType: 'rfi',
      recordId,
      filename: 'sketch.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    },
  });

const listed = async (who: Person, recordId: string) =>
  (await call(who, 'GET', `/attachments?recordType=rfi&recordId=${recordId}`)).statusCode;

describe('a file on a request', () => {
  it('is added by the company that asks while it is a draft, and by nobody else', async () => {
    const id = await draft();

    expect((await attach('engineer', id)).statusCode).toBe(201);
    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect((await attach(who, id)).statusCode, who).toBeGreaterThanOrEqual(403);
    }
    expect(await listed('resident', id)).toBe(404);
  });

  it('is fixed with the question, and read by the company asked', async () => {
    const id = await draft();
    const { rowVersion } = (await call('engineer', 'GET', `/rfis/${id}`)).json<RfiDetail>();
    const issued = await call('engineer', 'POST', `/rfis/${id}/issue`, { version: rowVersion });
    expect(issued.statusCode, issued.body).toBe(200);

    expect((await attach('engineer', id)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await attach('resident', id)).statusCode).toBeGreaterThanOrEqual(403);
    expect(await listed('resident', id)).toBe(200);
    // The client's side reads what was sent, and adds nothing to it.
    expect(await listed('developer', id)).toBe(200);
    expect((await attach('developer', id)).statusCode).toBeGreaterThanOrEqual(403);
    expect(await listed('stranger', id)).toBe(404);
  });
});
