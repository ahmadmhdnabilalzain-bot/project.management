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
- Drawings and submittals: the receiver reads them, but what their modules reserve for the company
  that made them (a new revision, publish, issue, change, send) moves to nobody, and companies that
  join later are not given its published drawings.
- Requests for information, their answers and payment claims move too. The receiver reads them and
  cannot change or close them. One it was itself asked stays its to answer. A claim's amount does not
  move: only the company that wrote it reads it (L-062), and the preview says so. A claim itself moves
  only to a party of its contract (see below).
- A route to suspend a company at once, and asking for the password again before a removal.
- A list of what was handed over: the audit log keeps hashes, not the records.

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
(`claimsThatStay`). It is the only contract-tied record type that a hand-over lists; a new one takes the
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
- a review step belongs to the workflow instance and is not touched by the hand-over.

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
