# Approval of subcontractors and suppliers (M23-8, U-106)

The contractor proposes a company for the project; the consultant and then the client decide. In
release 1 this is the record and the decision only: no gate, sign-in or submission checks it yet.

## 1. The record

A submittal of kind `party_approval`, so it has the numbering, files, revisions, comments,
notices, signature and register of every submittal. No second approval system is built.

| Field | Asked at submit | Note |
| --- | --- | --- |
| Proposed as | yes | `subcontractor` or `supplier` |
| Company name | yes | Typed: a proposed company need not be on record yet |
| Trade licence number | yes | The licence itself is the main file |
| Activities to approve | yes | |
| Classification | no | A supplier may hold none |
| References | no | A new company may have none |
| Municipality approval | no | A note, where the law or the authority asks for one (F-1) |

The free-text fields refuse amounts (L-062): the client and the consultants read them. The trade
(discipline) and a title are asked, as of every submittal.

## 2. The decision

| Step | Company | Who | Signed |
| --- | --- | --- | --- |
| Contractor check | The submitting contractor | Document controller | No |
| Consultant review | Lead consultant | Resident engineer | Yes |
| Client approval | Developer | Representative (`client_approval` of design 02 §3.4) | Yes |

- The template is `02.submittal_review_client`. The client's turn opens only when the consultant
  approves (A or B). A return or rejection by the consultant ends the round.
- A return or rejection by the client names a date to send it again, as the consultant's does.
- A project with no developer representative who can sign cannot send one: the submit says who is
  missing. Nobody decides for the client.
- A review sheet is issued for each of the two answers. The consultant's says the client is still
  to answer. **No file is stamped:** a licence is not a document to build from, and a stamp made at
  the consultant's answer would say for ever that the client had not answered.

## 3. Who reads it

The submitting contractor; the client and the consultant offices once it reaches them (L-083).
Other contractors read nothing.

## 4. Not built (later releases)

- Gates: submissions, attendance and site entry naming only approved companies.
- A link from the record to the company created on the project, and an "approved companies" view.
  Until then the register, searched by title or number, is the list.
- Expiry of the licence and a reminder before it.
