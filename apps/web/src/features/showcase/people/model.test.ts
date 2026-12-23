import { describe, expect, it } from 'vitest';
import {
  attendanceOn,
  documentState,
  expiryBoard,
  holderOf,
  isBlockedAtGate,
  namedWorkers,
  publishedCounts,
  type CompanyFacts,
  type Worker,
} from './model';

const companies: CompanyFacts[] = [
  { id: 'main', hasLogin: true, isMainContractor: true },
  { id: 'second', hasLogin: true, isMainContractor: true },
  { id: 'sub', hasLogin: false, isMainContractor: false },
  { id: 'client', hasLogin: true, isMainContractor: false },
];

const worker = (id: string, companyId: string, extra: Partial<Worker> = {}): Worker => ({
  id,
  companyId,
  trade: 'Mason',
  documents: { eid: 200, visa: 200 },
  attendance: 'PPP',
  ...extra,
});

const many = (count: number, companyId: string, trade = 'Mason') =>
  Array.from({ length: count }, (_, index) =>
    worker(`${companyId}-${trade}-${index}`, companyId, { trade }),
  );

describe('the state of a document', () => {
  it.each([
    [-1, 'expired'],
    [0, 'expiring'],
    [30, 'expiring'],
    [31, 'valid'],
  ])('at %i days is %s', (day, state) => {
    expect(documentState(day)).toBe(state);
  });
});

describe('the gate', () => {
  it('blocks a person with an expired permit, never for an expired passport alone', () => {
    expect(isBlockedAtGate({ permit: -1 })).toBe(true);
    expect(isBlockedAtGate({ passport: -1, permit: 40 })).toBe(false);
  });
});

describe('who reads names', () => {
  const workers = [worker('a', 'main'), worker('b', 'sub'), worker('c', 'second')];

  it('a company with a login holds its own, a record-only one is held by the main contractor', () => {
    expect(holderOf('second', companies, 'main')).toBe('second');
    expect(holderOf('sub', companies, 'main')).toBe('main');
  });

  it('shows each company its own people and no others', () => {
    expect(namedWorkers(workers, 'main', companies, 'main').map((w) => w.id)).toEqual(['a', 'b']);
    expect(namedWorkers(workers, 'second', companies, 'main').map((w) => w.id)).toEqual(['c']);
  });

  it('shows the client and the consultant no name at all', () => {
    expect(namedWorkers(workers, 'client', companies, 'main')).toEqual([]);
  });
});

describe('the counts for a party without names', () => {
  const counts = (workers: Worker[]) => publishedCounts(workers, companies, 'main');

  it('pools a trade below five with the next smallest until it holds five', () => {
    const result = counts([
      ...many(7, 'main'),
      ...many(2, 'main', 'Welder'),
      ...many(3, 'main', 'Rigger'),
      ...many(1, 'main', 'Painter'),
    ]);

    expect(result.companies).toEqual([
      {
        companyId: 'main',
        total: 13,
        trades: [
          { trade: 'Mason', total: 7 },
          { trade: null, total: 6 },
        ],
      },
    ]);
  });

  it('pools small companies, and only when the pool cannot be worked back', () => {
    const shown = counts([...many(6, 'main'), ...many(3, 'sub'), ...many(2, 'second')]);
    // sub and main are one holder; with second, 5 pooled people hold 3 of one holder.
    expect(shown.others).toBeNull();
    expect(shown.incomplete).toBe(true);
    expect(shown.total).toBe(6);
  });

  it('shows the pool of one holder when it holds five', () => {
    const shown = counts([...many(3, 'sub'), ...many(2, 'second')]);
    expect(shown.others).toBeNull();

    const one = publishedCounts(
      [...many(3, 'sub'), ...many(2, 'tiny')],
      [...companies, { id: 'tiny', hasLogin: false, isMainContractor: false }],
      'main',
    );
    expect(one.others).toBe(5);
    expect(one.total).toBe(5);
    expect(one.incomplete).toBe(false);
  });
});

describe('attendance of a day', () => {
  it('counts present, late, absent and blocked, and nobody before their start', () => {
    const workers = [
      worker('a', 'main', { attendance: 'P' }),
      worker('b', 'main', { attendance: 'L' }),
      worker('c', 'main', { attendance: 'A' }),
      worker('d', 'main', { attendance: 'X' }),
      worker('e', 'main', { attendance: '-' }),
    ];

    expect(attendanceOn(workers, 0)).toEqual({ present: 2, late: 1, absent: 1, blocked: 1 });
  });

  it('reads an earlier day from the end of the pattern', () => {
    expect(attendanceOn([worker('a', 'main', { attendance: 'AP' })], -1).absent).toBe(1);
  });
});

describe('the expiry board', () => {
  it('puts each document in its band, the expired first', () => {
    const board = expiryBoard([
      worker('a', 'main', {
        documents: { visa: -3, eid: 12, permit: 45, medical: 80, insurance: 200 },
      }),
    ]);

    expect(board.map((band) => [band.band, band.items.map((item) => item.kind)])).toEqual([
      ['expired', ['visa']],
      ['in30', ['eid']],
      ['in60', ['permit']],
      ['in90', ['medical']],
    ]);
  });
});
