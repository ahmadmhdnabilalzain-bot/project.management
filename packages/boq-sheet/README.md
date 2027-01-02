# @pm/boq-sheet

The one reader of bill-of-quantities files, and the exact arithmetic of quantities and money.
Design: `docs/design/bill-of-quantities.md` section 4. No database, no framework.

| Call                                           | Gives                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| `readSheet(bytes)`                             | the rows of an `.xlsx` (first sheet) or CSV file as text            |
| `parseBoqQuantities(rows)`                     | sections and items, **never a price**: the result has no such field |
| `parseBoqRates(rows)`                          | item numbers with a rate or a lump sum, in whole minor units        |
| `parseDecimal`, `formatDecimal`, `amountMinor` | exact arithmetic with `bigint`                                      |

Both parsers are all or nothing: any fault returns the faults (row, column, code) and no data. A
fault never repeats the value of a cell.

- Run: `pnpm --filter @pm/boq-sheet run test` (also `lint`, `typecheck`, `build`).
- When an import is refused: the fault's `row` is the row number of the file, `code` is one of
  `BoqFaultCode`, or of `SheetReadCode` when the whole file is refused.
