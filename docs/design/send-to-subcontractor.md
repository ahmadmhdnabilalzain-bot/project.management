# Sending a consultant's answer to a subcontractor

**Status:** slice 1 built, 23 December 2026. **Basis:** L-083, L-061, RULINGS ("Documents and email"),
ADR-0015 (D6, D7), [document jobs](document-jobs.md). This is the first narrow slice of the send of
the accepted design _specified against submitted_, section 4 (U-104), not yet on `main`. It names
what it leaves for later. Where it says nothing, that section holds.

## 1. What a person does

The contractor that sent a submittal, once the consultant has answered, picks a subcontractor on
the project and one of its confirmed contacts, ticks the stamped file and the review sheet, writes
one line, and sends. The record then shows who sent what to whom and when, and whether the mail
server took it.

## 2. Rules

| Rule                                                                                             | Refusal                                        |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| The sender holds `submittal:send_subcontractor` and acts for the company that sent the submittal | `403`, or `404` for who may not see the record |
| The answer has come back: the revision is approved, approved with comments, returned or rejected | `422 ANSWER_NOT_RETURNED`                      |
| No later revision has been answered: the subcontractor may build from what is sent               | `422 ANSWER_SUPERSEDED`                        |
| The revision names the contact's company as its subcontractor                                    | `422 NOT_SUBCONTRACTOR_WORK`                   |
| The contact is confirmed and not retired. There is no free-text recipient                        | `422 CONTACT_UNCONFIRMED`                      |
| Each file is the stamped file or the review sheet of this revision, and is ready                 | `422 FILE_NOT_SENDABLE`                        |
| Together at most 15 MB (a setting)                                                               | `422 ATTACHMENTS_TOO_LARGE`                    |
| At most 60 sends an hour for a company, over all its projects                                    | `429 RATE_LIMITED`                             |
| The line: at most 500 characters, no money                                                       | `422 MONEY_IN_TEXT`                            |

**Priced files.** Only the two files the product makes from a decision can be sent, so no other
upload leaves. That does not make them free of prices: the stamped file is the contractor's own
upload with the decision stamped on it, so whatever it holds goes with it. Neither a record nor a
file carries a price mark today, so nothing can be refused on that ground; the sender opens the file
before sending. When a price mark exists, a marked file is refused here.

**Too large: refused, not linked.** A link that expires needs external links (design 02, 2.8), which
do not exist. The refusal says which files and how large, so that the sender ticks fewer.

## 3. Contacts

`subcontractor_contacts`, private to the main contractor: the record-only company, a name, the
address (sealed, and a keyed hash), who added it and who confirmed it.

The address is sealed with a key of the installation (`MAIL_ADDRESS_SEALING_KEY`, held by the API
and the worker), not with the person data keys, which the worker does not have. The first key
writes; earlier keys still read, so it can be rotated. A contact that no key opens is listed without
its address and is retired and added again.

Retiring a contact deletes the address at once, and thirty days later its name and the hash. The
sends keep the company, the files and the time.

- One person adds a contact. **A second person types the address again to confirm it**, after
  signing in again (step-up). Until then nothing can be sent to it, and only the person who added
  it is shown the address: the second person types it without seeing it.
- A contact is never edited. A wrong or changed address: retire it, add a new one, confirm again.

This answers "address from its contact or typed": a typed address becomes a recorded and confirmed
contact first. An address typed into the send itself would break the ruling.

## 4. Sending

- One transaction: `submittal_sends` (contact, revision, line, sender), `submittal_send_files`
  (each file with its SHA-256), the audit event, the outbox event `document_send.requested.v1`
  (ids only). Neither log nor event holds an address.
- The worker sends it as an outside effect. Before it sends it runs **the route's own rules again**
  for the seat the sender holds then: the right to send, the company, the answer, the contact, and
  each file with the recorded hash. Otherwise `suppressed`. A send that has waited more than 24
  hours is `suppressed` too: the sender starts a new one.
- States: `waiting`, `sent` ("handed to the mail server", never "received"), `failed`,
  `suppressed` and `unknown`, each of the last three with a reason in words. A temporary refusal,
  where the server certainly did not take the message, is retried by the event platform; a permanent
  one fails at once.
- **Never twice by itself.** The worker records that it is about to hand the message over. A
  connection that breaks after that, a time-out or a worker that dies ends as `unknown`, "not sure
  it arrived": nothing is sent again unless the sender asks.
- A send gets eight tries; the last one ends it as `failed`, with its reason, so that a replay of
  its dead letter does nothing. A replay of a send still waiting is `suppressed` once the same files
  have gone to that contact again.
- The subject and the body are fixed, in English and Arabic (the Arabic lines marked right to
  left), with the title of the submittal in each. It names the sender and says to contact them: the
  platform keeps no address of its users, so it sets no `Reply-To`. It holds no link.

## 5. Who sees it

Contacts and sends are rows of the main contractor (table class PRV). The client, the consultant and
every other company get nothing from the database: not the address, not that anything was sent.

## 6. The mail port

`platform/email`: `EmailTransport.send(message, signal)`, answering _accepted_, _address refused_,
_refused_, _unavailable_ (certainly not taken) or _unknown_. One adapter, SMTP, set by the worker's
configuration (`MAIL_SMTP_HOST` and its companions). **Off by default:** without it a send fails with
"email is not set up on this installation". A half-set server stops nothing: the worker's readiness
is down on `mail` and its log names the variable. Production wants TLS. Tests use a fake; no real
address and no provider account.

## 7. The transmittal

Each send writes a transmittal in its own transaction (M02-8a), and its number starts the subject of
the email. The subcontractor is its one recipient and is given **no grant**: a company with no login
could read none (L-061), and the database refuses one. The client and the consultants see nothing of
it. By email the recipient holds no delivery time: the send says what became of the message.

**On paper.** `POST .../submittals/{id}/prints` records that the chosen documents of an answered
revision are handed to its subcontractor by a person: a transmittal whose sheet says "by hand", and
an audit entry. Every rule of section 2 holds except those of the contact, the size, the line and the
hourly limit, which belong to email.

## 8. Left for later

One PDF to print (section 10); until it is built the documents and the transmittal sheet are opened
one by one. The screen for printing. Submitted files and a price
mark; a secure link; a suppression list and a bounce mailbox; notification mail; the amendment of
ADR-0015 (text in the accepted design, 4.5), which the leader adds to the ADR; a demo seed.

## 9. Slices

1. API and worker: this page.
2. Web: the button on the answer, the preview, the list of what was sent, and the contacts. The
   contacts are looked after in the send dialog, for the subcontractor the revision names.

## 10. The one-file print pack

Design for [specified against submitted](specified-against-submitted.md) §4.4. The pack is a render
job of the template id `send-pack`, asked for by the print route; it has no template of its own,
needs no table of its own, and is tried again until the transmittal sheet exists. Not built: a list of
earlier hand-overs with their files (the screen offers the file of the one just recorded), and a
message to the person when a pack fails (the reason stays in the job's `failure_code`).

| Step | What                                                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | The print route writes the transmittal, as today (section 7), whose sheet is already asked for there, and in the same transaction records that a pack is wanted, with the ids and hashes of the chosen files |
| 2    | The cover sheet is that transmittal sheet: it names the transmittal, the project, the subcontractor and the documents. No second template is made                                                            |
| 3    | When the sheet is filed, the worker joins it, the review sheet and the stamped files, in that order, into one PDF (`joinPdfs`, confined qpdf). The pack waits for the sheet; it does not render one          |
| 4    | The pack is filed with the transmittal, not with the submittal revision, whose files the client and the consultants see (section 7); the sender opens it from the list of what was handed over               |

- **Comment list.** The review sheet prints every comment under its number, so the pack holds no
  second list. A separate list would repeat it.
- **Only PDF files.** A chosen file that is not a PDF cannot be joined: the print is refused and
  names the file, before a transmittal is written.
- **Nothing changes under the reader.** Each file is read again and checked against the hash written
  in the transmittal. A file that no longer matches fails the pack.
- **Refused by name.** A file that is protected (even one that only restricts use) or that cannot
  be read in full refuses the pack, and the refusal names the file.
- **Limits.** The files of one pack are read into memory together, so the join takes a limit on their
  total size, a limit on pages, and the memory and time limits of qpdf. The job sets the numbers.
  Annotations on a page stay; bookmarks do not.
- **Language.** The transmittal sheet is English only, as projects hold no document language yet; an
  Arabic cover follows when they do.
