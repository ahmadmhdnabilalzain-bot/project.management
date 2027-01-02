import { describe, expect, it } from 'vitest';
import { expand, getPaths, idsOf, Pool, tracesIn, childListsOf } from './api-walk';

const PROJECT = 'p1';
const CONTRACTS = '/v1/projects/{projectId}/contracts';

describe('the routes of a walk', () => {
  it('are every read of the published document, the sign-in redirects aside', () => {
    const document = {
      paths: {
        [CONTRACTS]: { get: {}, post: {} },
        '/v1/companies': { post: {} },
        '/auth/login': { get: {} },
        '/auth/callback': { get: {} },
        '/auth/step-up': { get: {} },
        '/auth/session': { get: {} },
      },
    };
    expect(getPaths(document)).toEqual(['/auth/session', CONTRACTS]);
  });

  it('come shortest first, so that a list is read before its records', () => {
    const document = { paths: { '/a/{id}/b': { get: {} }, '/a': { get: {} } } };
    expect(getPaths(document)).toEqual(['/a', '/a/{id}/b']);
  });
});

describe('the addresses of a route', () => {
  it('take the project, then the records its list answered', () => {
    const pool = new Pool();
    pool.add(`/v1/projects/${PROJECT}/contracts`, ['c1', 'c2']);
    expect(expand(`${CONTRACTS}/{contractId}/commercial`, [PROJECT], pool)).toEqual([
      `/v1/projects/${PROJECT}/contracts/c1/commercial`,
      `/v1/projects/${PROJECT}/contracts/c2/commercial`,
    ]);
  });

  it('are none while nobody was answered a record to name', () => {
    expect(expand(`${CONTRACTS}/{contractId}`, [PROJECT], new Pool())).toEqual([]);
  });

  it('take an organisation from the list of companies', () => {
    const pool = new Pool();
    pool.add('/v1/companies', ['o1']);
    expect(expand('/v1/organisations/{organisationId}/people', [PROJECT], pool)).toEqual([
      '/v1/organisations/o1/people',
    ]);
  });

  it('name a few records of a list, not all of a long one', () => {
    const pool = new Pool();
    pool.add('/a', ['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(expand('/a/{id}', [PROJECT], pool)).toHaveLength(5);
  });
});

describe('the records of an answer', () => {
  it('are the ids of its items, of a plain list, or of a named list', () => {
    expect(idsOf({ items: [{ id: 'a' }, { name: 'none' }] })).toEqual(['a']);
    expect(idsOf([{ id: 'b' }])).toEqual(['b']);
    expect(idsOf({ contracts: [{ id: 'c' }], total: 1 })).toEqual(['c']);
    expect(idsOf(null)).toEqual([]);
    expect(idsOf('text')).toEqual([]);
  });
});

describe('an amount in an answer', () => {
  const sums = { facade: 5_444_444, climate: 2_555_555 };

  it('is found in whole dirhams, in minor units and written out', () => {
    expect(tracesIn('{"sumMinor":544444400}', sums)).toEqual(['facade']);
    expect(tracesIn('AED 5,444,444.00', sums)).toEqual(['facade']);
    expect(tracesIn('2555555', sums)).toEqual(['climate']);
  });

  it('is not found in an answer without one', () => {
    expect(tracesIn('{"title":"Facade subcontract"}', sums)).toEqual([]);
  });
});

describe('the companies on a contract', () => {
  const list = '/v1/projects/p1/contracts';

  it('are the participants of the authority read of that contract', () => {
    const pool = new Pool();
    const body = {
      items: [{ id: 'c1', parties: [{ participantId: 'x' }, { participantId: 'y' }] }],
    };
    for (const [address, ids] of childListsOf(list, body)) pool.add(address, ids);

    expect(
      expand('/v1/projects/{projectId}/contracts/c1/authority/{participantId}', ['p1'], pool),
    ).toEqual([`${list}/c1/authority/x`, `${list}/c1/authority/y`]);
  });

  it('are not looked for where an answer names none', () => {
    expect(childListsOf(list, { items: [{ id: 'c1' }] })).toEqual([]);
    expect(childListsOf(list, null)).toEqual([]);
  });
});
