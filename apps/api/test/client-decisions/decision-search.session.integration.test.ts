/**
 * Client decisions in search, with real sessions: a company finds a decision exactly when its page
 * opens, and only by the words of the version it reads.
 */
import { type DecisionDetail, searchResponseSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  type Person,
  startStoryWith,
  stopStory,
} from '../document-control/submittal-story.fixture.js';

const BASE = '/client-decisions';
const EVERYONE = ['manager', 'developer', 'resident', 'engineer', 'stranger'] as const;

let draft: DecisionDetail;
let sent: DecisionDetail;

async function ready(titleEn: string) {
  const made = await call('manager', 'POST', BASE, {
    body: {
      titleEn,
      category: 'finish_selection',
      responseKind: 'answer',
      lang: 'en',
      addressedOrganisationId: IDS.client,
      dueDate: '2099-03-01',
      dueReasonCode: 'no_programme_link',
      description: 'Which one?',
      effectAreas: ['programme'],
      lateEffectText: 'The floor waits.',
      lateEffectLang: 'en',
    },
  });
  expect(made.statusCode, made.body).toBe(201);
  return made.json<DecisionDetail>();
}

async function step(who: Person, decision: DecisionDetail, name: string, body: object) {
  const response = await call(who, 'POST', `${BASE}/${decision.id}/${name}`, {
    body,
    version: decision.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionDetail>();
}

async function found(who: Person, words: string): Promise<string[]> {
  const response = await call(who, 'GET', `/search?q=${encodeURIComponent(words)}`);
  expect(response.statusCode, response.body).toBe(200);
  const { groups } = searchResponseSchema.parse(response.json());
  return groups
    .filter((group) => group.kind === 'client_decision')
    .flatMap((group) => group.items.map((item) => item.id));
}

const opens = async (who: Person, id: string) =>
  (await call(who, 'GET', `${BASE}/${id}`)).statusCode === 200;

beforeAll(async () => {
  await startStoryWith();
  draft = await ready('Travertine sample');
  sent = await step('manager', await ready('Basalt cladding'), 'submit', {});
});
afterAll(stopStory);

describe('search over client decisions', () => {
  it.each([
    ['a draft', () => draft.id, 'travertine'],
    ['a sent decision', () => sent.id, 'basalt cladding'],
  ])('finds %s exactly when its page opens', async (_name, id, words) => {
    const finders: Person[] = [];
    for (const who of EVERYONE) {
      const shows = await opens(who, id());
      expect(await found(who, words), who).toEqual(shows ? [id()] : []);
      if (shows) finders.push(who);
    }
    expect(finders).toContain('manager');
  });

  it('finds a returned decision for the others by the words last sent only', async () => {
    const returned = await step('developer', sent, 'return', { comment: 'Show a darker stone.' });
    const edited = await call('manager', 'PATCH', `${BASE}/${sent.id}`, {
      body: { titleEn: 'Granite cladding' },
      version: (await call('manager', 'GET', `${BASE}/${returned.id}`)).json<DecisionDetail>()
        .rowVersion,
    });
    expect(edited.statusCode, edited.body).toBe(200);

    expect(await found('manager', 'granite')).toEqual([sent.id]);
    expect(await found('developer', 'basalt')).toEqual([sent.id]);
    expect(await found('developer', 'granite')).toEqual([]);
  });
});
