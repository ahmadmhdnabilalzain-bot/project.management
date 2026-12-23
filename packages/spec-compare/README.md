# @pm/spec-compare

Compares what a specification asks of a building system with what a contractor offers in a submittal. Pure functions: no I/O, no clock, no AI.

- `compareOffer(spec, offer)` gives one result for each clause (`complies`, `better`, `deviates`, `missing` or `judge`), the standing of the maker against the vendor list and a summary.
- `compareRevisions(before, after)` says what a new revision resolved, what it broke and what is still open.

## Rules

- Nothing is guessed. A unit that cannot be converted exactly, a value of another type, a claimed equivalence or a requirement in words gives `judge`: a person must decide.
- Numbers are compared as exact fractions, never as binary floating point.
- Units: the same unit always compares. Conversion happens only inside one family of exactly defined units (for example m3/h and L/s, bar and kPa, months and years). Unit symbols are case-sensitive: `MW` is not `mW`.
- A standard matches by its number. `BS EN x` is `EN x` (the British edition of the same text). No other equivalence is assumed.
- A standard that says more or less than the one asked (a year, a part), a choice with a qualifier after it, and a "yes" with any text beside it are for a person to judge.
- An IP rating is two digits. It is better only when neither digit is lower; one higher and one lower, or an `X`, is judged.
- A maker is the same with or without its legal form, and Arabic digits are read as digits.
- A clause that was open and is now for a person to judge is `answered`, not `resolved`.
- The result never decides a review. The reviewer does.

Data errors (a repeated clause, an empty list, a range that is upside down) throw `SpecCompareError`.
