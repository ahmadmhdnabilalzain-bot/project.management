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
