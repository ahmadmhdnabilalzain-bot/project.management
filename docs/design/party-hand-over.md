# Party hand-over

Status: built (P-HANDOVER). The host previews and removes through
`GET` and `POST /v1/projects/{projectId}/participants/{participantId}/removal`, which suspends,
hands over and removes in one transaction. A company with no possible receiver is not suspended or
changed: the whole request is refused and it stays active.

A submittal that is still only in the leaving company's own internal check is taken back to draft in
that transaction and handed over with the other drafts: no other company was given the revision, and
nobody else could decide the step. Any other open approval step refuses the removal. The preview
lists what is taken back, and warns about records that name the company for a later step and about
blockers it holds or raised.

Not built:

- The people of a removed main contractor (see below).
- A payment claim moves only to a party of its contract (see below) and keeps its claimant in
  `owner_org_id`. The receiver reads it, cannot act on it, is not shown its amount (L-062), and
  companies that join later are not given it.
- A route to suspend a company at once, and asking for the password again before a removal.
- A list of what was handed over: the audit log keeps hashes, not the records.

## No company approves what it owns

- A company with a review open on a submittal of the leaving company cannot receive its records.
  The preview marks it `REVIEWING` and lists the submittal numbers, and the removal answers
  `OPEN_STEPS` with them: the review is decided
  first, or another company is chosen. Moving an open review to another company is not built.
- The holder recalls a review that the company that left had started, even after that company's own
  check. Others were given that revision, so it ends as withdrawn and a new draft opens.
- A consultant company cannot be given the right to create, send or close a submittal (the party
  ceiling), so a consultant host that receives submittals neither recalls nor sends them again.
- The holder reads the CAD files of its submittals, whoever uploaded them.

## The owner moves with the records

The receiver is made the originator of each record, and `owner_org_id` of the drawings, submittals
and requests for information of the leaving company, with their revisions, names the receiver. Every
rule that asks "is this mine?" then answers for the receiver: it revises, publishes, issues,
resubmits and closes, and a company that joins later is given what it would have been given before.

- Who wrote what stays in `created_by`, the review steps and the audit log.
- Only `pm_grants.hand_over_records` may change an owner. Its role may update that one column, and
  the guard triggers of the five tables are not run for it (`WHEN (current_user <> ...)`). A
  migration that recreates one of them keeps the clause; `participant-removal-ownership` fails
  otherwise.
- The three keys that hold the owner of a parent and its child are checked at the end of the
  function.
- A returned submittal is resubmitted by the company that holds it now. The engine takes that
  company from the submittal's own row, never from the request.
- On a draft the receiver may re-role or take off any file the draft names. Row security keeps an
  upload its uploader's, so a file of the company that left is not retired when taken off: it is set
  aside. It does not hold up the send and nobody lists or downloads it. A file the draft never named
  is set aside from the start.
- When a submittal comes back and its sender has left, the people of the company that holds it are
  told, whether or not their role may send it again.
- A request that was put to the receiver keeps its asker, because no company asks itself. The
  receiver answers it and nobody can close it.
- An answer stays in the name of the company that gave it, so the answers of a company that has left
  are not passed to companies that join later.

## Problem

Only an originator may grant and revoke, only an `active` organisation may call those functions, and a
removed organisation reads nothing. A record whose only originator leaves would have nobody who
controls it.

## Order

1. **Suspend** the participant. It keeps reading and takes no new action.
2. **Hand over** its records to a chosen organisation.
3. **Remove** the participant.

## Rules

1. Removing a participant is refused while its organisation is the only originator of any record.
2. `pm_grants.hand_over_records(from_org, to_org)`, a `SECURITY DEFINER` function, adds
   `to_org` as originator wherever `from_org` was the only one, then drops the grants of `from_org`.
3. Only the host organisation may call it, under the permission `participant:hand_over`. Each call
   writes one audit event with the number of records.
4. `to_org` is the host or the main contractor, `active` and with a login. A person chooses it. It is
   never picked automatically.
5. It locks the same rows as `revoke_record_access`, and ships with a race test against it.
6. Removing a participant revokes every grant its organisation still holds on the project, in the same
   transaction. A party that is added again starts with none and gets back only what is granted anew.
   Only an appointment that is `active` or `suspended` with a login keeps an organisation's grants, or
   counts as another originator; an invited or record-only one does not.

The original author stays readable in the record itself and in the audit log.

## Records tied to a contract

A payment claim, with its step notes, moves only to a company that is a party of the claim's contract.
The database function decides it, so no caller can go round it. A claim that does not move stays with
the record of the company that left: nobody is its originator, the other parties of the contract read
it as before, and the removal goes on. The preview says how many claims would stay for each receiver
(`claimsThatStay`). It is the only contract-tied record type that a hand-over lists (it keeps its claimant); a new one takes the
same rule in `pm_grants.may_receive`.

## Work the receiver already had

A company holds one grant on a record, so a receiver that was reviewing a submittal or answering a
question gets `originator` in place of that grant. The database requires this: a company that is the
only originator of a record cannot be removed. Holding `originator` must therefore never take work
from the receiver:

- a request for information is still waiting for the company it is addressed to when that company
  holds `originator` on it;
- the files of an answer go to whoever holds `originator` on the request, not to `owner_org_id`,
  which may name a company that has left;
- a review step belongs to the workflow instance and is not touched by the hand-over; the receiver
  holds none on what it receives (above).

`test/participant-removal-goes-on.http.integration.test.ts` walks both. Not proven: a drawing under
review by the receiver, and the stamped file of a submittal decided after its author has left.

## Known limit: the people of a removed main contractor

A main contractor holds the workers of record-only subcontractors (`worker`, `project_person`).
If it is removed and replaced, those records stay with it: the replacement enters the people
again, and the removed company keeps access to what it entered. The hand-over slice has to move
them or close them; rule 6 covers record grants only.

## Before the payment claim module

A party that reads a grant row can see which other organisations hold the same record. Before the
first record whose holders are themselves confidential, limit the grant rows a caller can read to
those of records the caller holds.
