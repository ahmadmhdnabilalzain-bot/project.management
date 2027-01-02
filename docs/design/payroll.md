# Design: workforce time and payroll (release 3)

- **Status:** Draft for leader review
- **Slices of:** [later-releases-plan.md](../product/later-releases-plan.md), R3: "Time allocation,
  productivity", "Overtime, leave, gratuity", "Payroll and WPS file; late-wage monitor (U-84)".
- **Reads with:** [spec 06](../product/modules/06-resources-and-supply-chain.md) (§5.2, R-27 to
  R-35, R-51, §7, §10.1), [site attendance](06-site-attendance.md),
  [staff and company documents](staff-and-company-documents.md),
  [ADR-0006](../decisions/0006-uae-regulatory-rule-packs.md), `RULINGS.md` §2, §6 and §15.

Every legal figure below **needs professional review** before a company is paid by it. The
figures and their sources are the ones recorded in spec 06 §7 (retrieved 2026-12-07). This
design did not read the sources again.

## 1. Who sees pay

A company's pay records are read by that company only, and inside it by the people who hold a pay
permission. No other company reads them: not the client side, not a consultant, not a main
contractor above a subcontractor, not the host.

| Rule                                                                                                                    | How it holds                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every table that holds a wage, an amount, a bank account or a pay slip is class **PRV**, owned by the employing company | Row-level security, restrictive `prv_owner_org` policy; no grants are ever written for these tables                                                                                                            |
| Only a company's own people are on its payroll                                                                          | A pay profile needs `worker.owner_org_id = worker.employer_org_id = caller's organisation`, checked by the database                                                                                            |
| Inside the company: HR, payroll and finance                                                                             | `contractor_hr` prepares and sees; `finance_manager` approves and exports; `wps_submitter` submits. The gate operator (`timekeeper_hr`), `hr_officer`, project managers and foremen see hours, never pay       |
| A host administrator role opens nothing                                                                                 | RULINGS §15 "One source for narrowing"                                                                                                                                                                         |
| Events, audit entries, logs, search and the assistant carry no amount                                                   | Events carry ids and counts. The audit log holds a keyed hash of an amount decision, as for the cost of a non-conformance. This replaces the "totals only" of spec 06 E-52, which R7 of RULINGS does not allow |

Subcontractors have no login (L-061), so the platform runs no payroll for a record-only
subcontractor, even where the main contractor holds its workers' gate records.

## 2. Scope

| In release 3                                                               | Not here                                                                           |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Day records and time allocation from confirmed attendance                  | Productivity norms (next slice of the same row)                                    |
| Overtime, rest-day and holiday premiums, leave, sick leave, gratuity       | Pensions of nationals (flagged only, spec 06 R-35)                                 |
| Pay run with a second person, pay slip, WPS salary file, late-wage monitor | Sending money; posting to a ledger (R4)                                            |
| Wages in AED                                                               | Free zones with their own employment law (DIFC, ADGM): refused until a pack exists |

## 3. From attendance to a day

Attendance holds no money (RULINGS §6). Payroll reads confirmed events through a port of the
attendance module and writes its own records.

1. Only events with `verification = verified` count (R-51). An unverified event of the day marks
   the day **needs review**.
2. Events of one worker are paired `in` to `out` in time order. A pair belongs to the Dubai date
   of its `in`, so a night shift stays one day.
3. An `in` without an `out`, an `out` without an `in`, or a pair longer than the company's
   longest shift (a setting, default 16 hours) counts no time and marks the day.
4. Where a stretch of work is longer than five hours without a recorded break, the company's
   unpaid break is taken off and the day is marked. Nothing is taken off silently.
5. A person with the right to do so may correct a day, with a reason. The correction is a new
   row; the events never change.
6. A day that needs review blocks its pay line until a person has confirmed or corrected it.

**Records:** `work_day` (worker, date, worked minutes, normal, day overtime, night overtime,
rest-day or holiday flag, marks) and `time_allocation` (day, project, location, activity code,
minutes). Allocation may not exceed the day's worked minutes; the rest shows as **not
allocated**. Allocation has no effect on pay.

Both are PRV to the employer. A main contractor that runs the gate sees the raw events as today,
not these records.

## 4. Classifying time

| Figure (pack key)                  | Value                     | Source in spec 06 | State                     |
| ---------------------------------- | ------------------------- | ----------------- | ------------------------- |
| `labour.hours.normal_daily`        | 8 h                       | UR-1, Art. 17(1)  | needs professional review |
| `labour.hours.ramadan_reduction`   | 2 h a day; dates per year | UR-2              | needs professional review |
| `labour.overtime.day_premium_bp`   | 25% over the basic hour   | UR-3, Art. 19     | needs professional review |
| `labour.overtime.night_premium_bp` | 50% over the basic hour   | UR-3              | needs professional review |
| `labour.overtime.night_window`     | 22:00 to 04:00            | UR-3              | needs professional review |
| `labour.overtime.max_daily`        | 2 h                       | UR-3              | needs professional review |
| `labour.hours.max_per_three_weeks` | 144 h of all work         | UR-3              | needs professional review |
| `labour.restday.premium_bp`        | 0.50 of the basic day     | UR-4, Art. 19(4)  | needs professional review |
| `labour.holiday.premium_bp`        | 0.50 of the basic day     | UR-5, Art. 28(2)  | needs professional review |

- The day's normal hours come from the person's contract, never above the pack's figure; in the
  Ramadan dates of the year they are reduced. The dates are data, entered when announced. Without
  them a run for that month says so and cannot be approved.
- Time above the normal hours is overtime. Night overtime is the part inside the night window.
  A person marked as working shifts gets no night uplift.
- The two limits **warn, they never cut pay**: time worked is paid, and the run lists who passed
  a limit.
- Rest day (from the person's contract) and public holiday (from the company's calendar): the
  day earns either a substitute day off or the day's wage plus the premium. HR chooses per day;
  until chosen the line is blocked. Where night and rest-day uplifts meet, the higher single one
  is used and the line is marked for review (spec 06 Q-L2).
- **Which minutes each uplift covers.** No minute carries two. The day wage and rest-day (or
  holiday) premium are for the day's normal hours: one of each, however few are worked. Time above
  the normal hours is overtime at the overtime rate, with no rest-day premium on it, and is paid
  even when the day is swapped for a day off. With a basic of AED 3,000 and an 8-hour day:

  | Rest day worked             | Day wage + premium | Overtime                                           | Total  |
  | --------------------------- | ------------------ | -------------------------------------------------- | ------ |
  | 10 hours, 07:00 to 17:00    | 100 + 50           | 2 h × 12.50 × 1.25 = 31.25                         | 181.25 |
  | 10 hours, 14:00 to midnight | 100 + 50           | 2 h × 12.50 × 1.50 = 37.50 (inside 22:00 to 04:00) | 187.50 |

- The midday break (UR-13) is a safety rule and changes no pay.

## 5. Money

- Amounts are integer **fils**. A line is computed as one fraction and rounded once, half up.
- Hourly basic: `basic ÷ 30 ÷ normal daily hours` (`labour.calendar.days_per_month = 30`, Art. 67; the
  use of this divisor is itself to be confirmed).
- Overtime: `minutes × hourly basic × multiplier`.
- Rest day or holiday worked and not swapped for a day off: `day wage + premium × basic ÷ 30`.
  R-29 sets the day wage to `basic ÷ 30`. The law's "wage of that day" may mean the wage with
  allowances: **a professional should decide**, and the pack key `labour.restday.day_wage_base`
  (`basic` or `wage`) records the answer.
- **Part month and unpaid days:** the monthly wage × paid days ÷ the calendar days of that month
  (28 to 31). Paid days are the employed days less the unpaid ones; a half-paid day counts half.
  No paid day gives 0, one more paid day always gives more, and every day paid gives the full wage.
  This divisor differs from the 30 of the hourly and day rates: **needs professional
  confirmation**.
- Multipliers are minimums. A company may pay more per person, never less.

## 6. Leave and sickness

| Figure (pack key)                                                                         | Value                                      | Source        | State                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------ | ------------- | ------------------------- |
| `labour.leave.annual.days_per_year`                                                       | 30 per year                                | UR-6, Art. 29 | needs professional review |
| `labour.leave.annual.days_per_month_partial`, `partial_after_months`, `full_after_months` | 2, for more than 6 and less than 12 months | UR-6          | needs professional review |
| `labour.leave.sick.pay_tiers`                                                             | 15 days full, then 30 half, then 45 unpaid | UR-7, Art. 31 | needs professional review |
| `labour.leave.maternity.pay_tiers`                                                        | 45 days full, then 15 half                 | UR-8, Art. 30 | needs professional review |

- Unpaid days are taken off the service **before** the band is chosen (R-32): seven months of
  service with 60 unpaid days is under six months and earns nothing yet.
- `leave_record`: type, from, to, approval by a second person, medical report for sickness
  (an attachment, S4). Accrual is computed, never stored as a balance that can drift.
- No paid sick leave in probation. The year in which the 90 days count is the service year;
  this is unverified (spec 06 Q-L3).
- Carry-over and cash settlement follow the company's policy; the executive regulations were not
  read (Q-L4).

## 7. Gratuity (end of service)

| Figure (pack key)                                           | Value                                 | Source           | State                     |
| ----------------------------------------------------------- | ------------------------------------- | ---------------- | ------------------------- |
| `labour.eosb.min_service_years`                             | 1                                     | UR-9, Art. 51    | needs professional review |
| `labour.eosb.days_per_year_first_five` / `first_tier_years` | 21 days for each of the first 5 years | UR-9             | needs professional review |
| `labour.eosb.days_per_year_after_five`                      | 30 days for each later year           | UR-9             | needs professional review |
| `labour.eosb.cap_wage_years`                                | 2 years of basic (24 months)          | UR-9, Art. 51(6) | needs professional review |
| `labour.calendar.days_per_year`                             | 365                                   | Art. 67          | needs professional review |

`service days` are calendar days minus unpaid absence; `years = service days ÷ 365`; the base is
the last basic wage; parts of a year count in proportion. The statement shows every step.
**For the reviewer:** dividing by 365 lets leap days add a little to long service. It is what
spec 06 R-35 says; a professional should confirm it.

Nationals are flagged and not calculated. Piece-rate workers are not in the first slices.

## 8. Deductions

Each deduction names its legal basis and its evidence (R-27). Limits, all as a share of the
period's wage, and all **need professional review**:

| Pack key                                       | Limit                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `labour.deduction.overpayment_recovery_max_bp` | 20%                                                               |
| `labour.deduction.penalty_max_bp`              | 5%                                                                |
| `labour.deduction.judgment_debt_max_bp`        | 25% (alimony may exceed)                                          |
| `labour.deduction.damage_max_days_per_month`   | 5 days of the full daily wage (monthly ÷ 30), in a part month too |
| `labour.deduction.total_max_bp`                | 50%                                                               |

The percentage limits are of the wage of the period, so a part month lowers them.

A line over a limit is **blocked and named**, never cut without a word.

## 9. The pay run

```mermaid
stateDiagram-v2
    [*] --> draft: HR opens the month
    draft --> calculated: calculate
    calculated --> in_review: HR submits
    in_review --> calculated: finance returns, with a reason
    in_review --> approved: a second person approves
    approved --> submitted: salary file made and uploaded by a person
    submitted --> accepted: bank acknowledgement recorded
    submitted --> calculated: bank rejects
    accepted --> closed
```

- **Second person:** the approver is never the preparer, and never the one who submits the file.
  A company may require three different people. The database refuses the same person, not only
  the screen.
- **Whoever entered a pay profile or bank account** of a person on the run does not approve it,
  however long before the month: terms entered early still decide what is paid. Slice 6 enforces
  this in the database, which needs who entered both records.
- One open run per company and month. A run freezes its inputs: pay profiles, days, leave,
  deductions and the **rule pack id, version and content hash**.
- A line is `ready`, `blocked` (with every reason by name and a link) or `left out` (by a person,
  with a reason). A run with a blocked line cannot be submitted.
- Correcting an approved or paid month is a new adjustment line in a later run. A closed run
  never changes.

**Pay slip:** one bilingual document per line, made from the frozen run. A worker has no login
(L-061), so HR prints or hands over; the platform records that it did.

## 10. The salary file (WPS)

- One file per employer and month, made only from an approved run.
- The layout in spec 06 §10.1 (EDR, EVP, SCR) comes from a bank's guide, not from the Central
  Bank. It is **unverified**. It lives in a versioned template (`wps.sif.layout_version`), and the
  screen says "check with your bank" until a professional confirms the layout.
- Checks before export: lengths, dates, counts, totals equal the sum of parts, no negatives, one
  month, no person twice, every person with a labour card number and account. Every line must
  be of the month of the file, and the file must name its projects and a real day of making.
- A project in DIFC or ADGM is refused: their employment law has no rule pack, and the federal
  figures must not stand in for it.
- A file made from unverified rules starts with a line that says it is not for submission, so that
  no bank takes it. The screen labels the figures the same way.
- Unpaid time and deductions come off the basic wage first, then off the other columns, because the
  file takes no negative amount. This order is a platform choice: **confirm with the bank**.
- The platform never sends the file. A person uploads it and records the answer. The file is PRV,
  its hash is kept, and every download is audited.

## 11. Late-wage monitor

| Figure (pack key)          | Value                              | Source               | State                     |
| -------------------------- | ---------------------------------- | -------------------- | ------------------------- |
| `wps.due_day`              | 1st of the following month         | UR-10, Res. 340/2026 | needs professional review |
| `wps.compliance_threshold` | 85% of wages due                   | UR-10                | needs professional review |
| `wps.escalation_days`      | 0, 2, 5, 11, 16 after the due date | UR-11                | needs professional review |

For each month the monitor shows the due date, what share of wages the bank has accepted, days
late and the next step of the ministry's ladder. It warns HR and finance of the own company by
day 22, 26 and 28 (internal dates, settings) and daily once late. A month with no run at all is
late too. Notices carry no amount.

## 12. Data

All PRV to the employer unless said.

| Table                                                | Holds                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pay_profile`                                        | per worker, effective-dated: basic, allowances by WPS kind, normal hours, rest day, shift flag, start and end of service |
| `pay_identity`                                       | labour card person id and account, encrypted under the person's key; shown masked                                        |
| `work_day`, `work_day_correction`, `time_allocation` | section 3                                                                                                                |
| `leave_record`                                       | section 6                                                                                                                |
| `pay_deduction`                                      | basis, amount, evidence, months                                                                                          |
| `pay_run`, `pay_line`                                | section 9; the parts, totals, blockers and warnings of a line are one value sealed under the person's key                |
| `pay_salary_file`                                    | template version, hash, who made it, acknowledgement                                                                     |
| `pay_slip_issue`                                     | line, who handed over, when                                                                                              |
| `pay_setting`                                        | company: longest shift, unpaid break, warning days, three-person rule                                                    |

A fitness test keeps the rule of `06-site-attendance.md` true: no attendance table gains an
amount column.

## 13. Code and slices

| #   | Slice                                                                             | Where                                | Size |
| --- | --------------------------------------------------------------------------------- | ------------------------------------ | ---- |
| 1   | Day records, allocation and the calculations, pure and tested                     | `packages/payroll`                   | M    |
| 2   | The federal labour pack, unverified, and the figures read from it with their pins | `packages/rules`, `packages/payroll` | S    |
| 3   | Pay profiles, identity, settings; permissions and walls                           | `apps/api` module `payroll`          | L    |
| 4   | Day records from attendance, corrections, allocation                              | API and web                          | L    |
| 5   | Leave and deductions                                                              | API and web                          | L    |
| 6   | Pay run, second person, pay slips                                                 | API and web                          | L    |
| 7   | Salary file and acknowledgements                                                  | API                                  | M    |
| 8   | Late-wage monitor and gratuity statements                                         | API and web                          | M    |

The keys are those of [rule-pack-sources.md](../research/rule-pack-sources.md) §8.3.
`packages/payroll` takes the rule values as an input (`payRulesFrom` reads them through a lookup
the caller supplies), reads no clock, no database and no rules registry, and returns each amount with the steps that made it. The API resolves the pack
(ADR-0006) and stores its pin with every run. A production registry refuses an unverified pack,
so no installation can run real pay before the review is recorded.

## 14. Open questions

For a professional: everything marked above; spec 06 Q-L2, Q-L3, Q-L4; the divisor of the hourly
wage; the overall cap on deductions (the research pass did not re-check it); which day's pack a
month uses when a figure changes inside it; leap days in gratuity; the salary file layout (Q-L1).

For the owner: spec 06 Q-B3 asks whether the platform **replaces** a client's payroll system or
only prepares labour hours and the salary file from another one. The slices above assume it
replaces it. Slices 1 to 4 serve both answers, so nothing waits yet.
