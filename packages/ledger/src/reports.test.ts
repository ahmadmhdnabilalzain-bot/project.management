import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { post, reverse, type Ledger } from './ledger.js';
import {
  accountStatement,
  balanceSheet,
  partyBalances,
  profitAndLoss,
  trialBalance,
} from './reports.js';
import { books, capital, cr, draft, dr } from './test-books.js';

const trading = (): Ledger => {
  const entries = [
    capital('2026-01-02', 10_000n),
    draft('2026-01-15', [
      dr('1100', 1_050n, { party: 'client' }),
      cr('4000', 1_000n),
      cr('2100', 50n),
    ]),
    draft('2026-02-03', [
      dr('5000', 400n, { project: 'tower' }),
      dr('1200', 20n),
      cr('2000', 420n, { party: 'steel' }),
    ]),
    draft('2026-02-10', [dr('1000', 500n), cr('1100', 500n, { party: 'client' })]),
  ];
  return entries.reduce((ledger, one) => post(ledger, one, 'badr').ledger, books());
};

describe('the statements', () => {
  it('give a trial balance whose two columns agree', () => {
    const balance = trialBalance(trading(), '2026-02');
    expect(balance.rows.find((row) => row.account === '1100')).toEqual({
      account: '1100',
      debit: 550n,
      credit: 0n,
    });
    expect(balance.totalDebit).toBe(balance.totalCredit);
    expect(trialBalance(trading(), '2026-01').rows.map((row) => row.account)).toEqual([
      '1000',
      '1100',
      '2100',
      '3000',
      '4000',
    ]);
  });

  it('give the result of a span of months', () => {
    expect(profitAndLoss(trading(), '2026-01', '2026-02')).toEqual({
      income: 1_000n,
      expense: 400n,
      result: 600n,
    });
    expect(profitAndLoss(trading(), '2026-02', '2026-02').result).toBe(-400n);
  });

  it('give a balance sheet that holds', () => {
    expect(balanceSheet(trading(), '2026-02')).toEqual({
      assets: 11_070n,
      liabilities: 470n,
      equity: 10_000n,
      resultNotYetClosed: 600n,
    });
  });

  it('give what each customer and supplier owes or is owed', () => {
    expect(partyBalances(trading(), 'receivable', '2026-02')).toEqual(new Map([['client', 550n]]));
    expect(partyBalances(trading(), 'payable', '2026-02')).toEqual(new Map([['steel', 420n]]));
    expect(partyBalances(trading(), 'payable', '2026-01')).toEqual(new Map());
  });

  it('give an account with its opening, lines and closing balance', () => {
    const statement = accountStatement(trading(), '1100', '2026-02', '2026-02');
    expect(statement).toMatchObject({ opening: 1_050n, closing: 550n });
    expect(statement.lines).toEqual([
      { number: 4, date: '2026-02-10', memo: 'A test entry', amount: -500n },
    ]);
    expect(() => accountStatement(trading(), '0000', '2026-01', '2026-02')).toThrow(
      'UNKNOWN_ACCOUNT',
    );
  });

  it('hold for any set of entries and reversals', () => {
    const codes = ['1000', '1200', '2100', '3000', '4000', '5900'];
    const one = fc.record({
      from: fc.constantFrom(...codes),
      to: fc.constantFrom(...codes),
      amount: fc.bigInt(1n, 10n ** 20n),
      month: fc.integer({ min: 1, max: 9 }),
      undo: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(one, { maxLength: 20 }), (moves) => {
        let ledger = books();
        for (const move of moves) {
          const date = `2026-0${move.month}-15`;
          const posted = post(
            ledger,
            draft(date, [dr(move.to, move.amount), cr(move.from, move.amount)]),
            'badr',
          );
          ledger = posted.ledger;
          if (move.undo) {
            ledger = reverse(ledger, posted.entry.number, {
              date,
              reason: 'x',
              preparedBy: 'amal',
              postedBy: 'badr',
            }).ledger;
          }
        }
        const balance = trialBalance(ledger, '2026-12');
        expect(balance.totalDebit).toBe(balance.totalCredit);
        const sheet = balanceSheet(ledger, '2026-12');
        expect(sheet.assets).toBe(sheet.liabilities + sheet.equity + sheet.resultNotYetClosed);
        if (moves.every((move) => move.undo)) expect(balance.rows).toEqual([]);
      }),
    );
  });
});
