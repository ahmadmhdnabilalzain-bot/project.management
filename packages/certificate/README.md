# @pm/certificate

The arithmetic of a payment certificate (spec 05, sections 6.1 and 6.3). Pure functions: no I/O, no clock, no database. Slice C-7 stores certificates on top of it.

- `valueCertificate(input)` gives the gross valuation, retention, advance recovery, net valuation and the net due this period.
- `payableWhenPaid` and `exceedsSubcontractValue` hold the subcontract rules (R-18 to R-20).
- `accruedDelayDamages` gives delay damages to date (R-17).

## Rules

- Amounts are whole fils, rates are basis points, quantities are ten-thousandths. All are exact integers.
- Each measured line is rounded half-up on its own. Advance recovery is worked as one fraction and rounded once.
- A refusal is a `CertificateError` that names the figure and never its value: certificate amounts are private (L-062).
- VAT, retention release and anything after taking-over are not here.
