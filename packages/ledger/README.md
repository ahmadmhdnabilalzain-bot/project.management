# @pm/ledger

The rules of the company accounts, slice A1 of `docs/design/company-accounts.md`. No I/O, no
database, no clock.

| File          | Holds                                                                            |
| ------------- | -------------------------------------------------------------------------------- |
| `chart.ts`    | The chart of accounts and what makes one valid                                   |
| `periods.ts`  | Months, closing in order, where a late document goes                             |
| `entry.ts`    | An entry before posting, and every fault of one                                  |
| `ledger.ts`   | Posting, reversal, year end, periods, over books held in memory                  |
| `year-end.ts` | The lines of the closing entry                                                   |
| `reports.ts`  | Trial balance, profit and loss, balance sheet, party balances, account statement |

- Money is `bigint` fils. It does not go through `JSON.stringify`: convert at the boundary.
- A refusal is a `LedgerError` with a `code`; an invalid entry or chart lists every fault in
  `problems`, each with its line or account.
- A caller with a database applies `draftProblems`, `postingMonth`, `reversedLines` and
  `closingLines` to its rows, and states the uniqueness of numbers and sources as constraints.
- One person posts only an entry whose `source` names a document with its own preparer and a
  different approver. A caller fills `source` from the owning module, never from a request body,
  and passes authenticated user ids as people.
- Posting, reversal and year end copy named fields only: nothing else on the object enters the books.
- One source entry per document **and event** (accrual, payment). After a reversal it may be posted
  again.
- A year-end entry is taken back in its own month only (reopen it first), and not while a later
  year is closed. A closed retained earnings account takes no closing line.
- Tax rates are not here: they come from a rule pack (ADR-0006).

Check: `pnpm --filter @pm/ledger lint typecheck test build`.
