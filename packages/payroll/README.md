# @pm/payroll

Workforce time and pay arithmetic (design [payroll.md](../../docs/design/payroll.md), slice 1).
Pure functions: no database, no clock, no rule registry. Money is whole **fils**, time is whole
**minutes**, dates are UAE calendar dates.

> **Every statutory figure needs professional review before it pays anyone.** This package holds
> none: the caller passes `PayRules`, resolved from a rule pack (ADR-0006).

| Function                                              | Answers                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| `buildWorkDays`                                       | Which days were worked, from clock events, and which need a person |
| `checkAllocation`                                     | How much of a day is booked to work                                |
| `classifyTime`, `limitWarnings`                       | Normal, overtime and night overtime; limits passed                 |
| `computePayLine`                                      | One person's month: parts, blockers, warnings, net                 |
| `earnedLeaveHundredths`, `sickPaidBp`, `tieredPaidBp` | Leave earned and paid shares                                       |
| `gratuity`                                            | End of service                                                     |
| `buildSalaryFile`, `salaryColumns`                    | The WPS salary file, or every reason it cannot be made             |
| `checkDeductions`                                     | Which limit a month's deductions break                             |

## Choices to confirm in review

- Each pay part is summed exactly and rounded once, half up.
- A part month or unpaid days: the wage × paid days ÷ the days of that month. **Needs professional
  confirmation**; the hourly and day rates divide by 30.
- The damage limit counts days of the full monthly wage; the percentage limits are of the period's.
- Overtime uses the day's normal minutes in the hourly rate, so a Ramadan hour is worth more.
- Gratuity divides service days by 365, so leap days add a little to long service.
- A blocked line still shows its parts; `netFils` is `null` when a deduction breaks a limit or
  lacks its paper.
- An error names the field and never an amount.

## Where the figures come from

`payRulesFrom` reads them from a rule pack through a lookup that the caller supplies, and records
the pins of the packs it read in `rulePacks`. A pay line and a gratuity statement carry those pins.
The federal pack is `FEDERAL_LABOUR_PACK` of `@pm/rules`. Nothing in it is verified: a production
registry refuses it until a professional has checked every figure.

## The salary file

`buildSalaryFile` takes the ready lines of one employer and month. It refuses a project in DIFC or
ADGM, whose own employment law has no rule pack. A file made from unchecked rules starts with a
line saying it is not for submission. The layout is a bank's guide and is **unverified**. The order
in which reductions come off the columns is a platform choice. **Confirm both with the bank.** No
screen or API calls it yet: it needs an approved pay run.
