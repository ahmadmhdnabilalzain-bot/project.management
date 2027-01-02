import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CompanyActors from '../src/modules/staff-documents/company-actor.js';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * A list, a count and a search over many papers say nothing of a paper the caller could not open.
 * No company role today holds some paper permissions and lacks another, so the health permission
 * is taken away here, under the real routes.
 */
const taken = vi.hoisted(() => new Set<string>());
vi.mock('../src/modules/staff-documents/company-actor.js', async (original) => {
  const real = await original<typeof CompanyActors>();
  return {
    ...real,
    mayCompany: (...[actor, permission]: Parameters<typeof real.mayCompany>) =>
      !taken.has(permission) && real.mayCompany(actor, permission),
  };
});

const HEALTH_NUMBER = 'HI-660-4242';

let world: CompanyPapers;
let hr: Company;
let personId: string;

const soon = () => new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

interface Listed {
  readonly id: string;
  readonly papers: { readonly onFile: number; readonly expiringSoon: number };
}

const listed = async (): Promise<Listed | undefined> => {
  const reply = await hr.get('people');
  expect(reply.status, reply.text).toBe(200);
  return (reply.body.data as unknown as readonly Listed[]).find((each) => each.id === personId);
};

const found = async (q: string): Promise<readonly string[]> => {
  const reply = await hr.call('POST', hr.path('people/search'), {}, { q });
  expect(reply.status, reply.text).toBe(200);
  return reply.body.data.map((each) => each.id);
};

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
  personId = (await world.newPerson(hr)).id;
  const papers = [
    { code: 'P-PASSPORT', number: NUMBER, expiryDate: '2031-01-01' },
    { code: 'P-HEALTHINS', number: HEALTH_NUMBER, expiryDate: soon() },
  ];
  for (const { code, ...paper } of papers) {
    await world.submitted(hr, `people/${personId}/documents`, {
      ...paper,
      documentTypeId: await world.typeId(code),
      issueDate: '2020-01-01',
    });
  }
});

afterAll(() => world.stop());

describe('a reader who may not open health papers', () => {
  it('is counted them only while they may open them', async () => {
    expect((await listed())?.papers).toMatchObject({ onFile: 2, expiringSoon: 1 });

    taken.add('person_document:view_health');
    try {
      expect((await listed())?.papers).toMatchObject({ onFile: 1, expiringSoon: 0 });
    } finally {
      taken.clear();
    }
  });

  it('finds nobody by the number of one', async () => {
    expect(await found('4242')).toEqual([personId]);

    taken.add('person_document:view_health');
    try {
      expect(await found('4242')).toEqual([]);
      expect(await found(NUMBER.slice(-4))).toEqual([personId]);
    } finally {
      taken.clear();
    }
  });
});
