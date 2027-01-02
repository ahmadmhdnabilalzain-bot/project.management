# Chat chain verification

Every text a chat message has had, and its removal, is one sealed entry in the chain of its
conversation or record thread (ADR-0020 D2). The worker's job `chat.chain-verification` recomputes
every chain once a day and changes nothing in them.

## What a run does

1. Takes the tenant's message key from the key port. It never makes one.
2. Reads the chains as the login `pm_auditor`, which can read the sealed columns and write nothing,
   the longest unverified first, in batches.
3. Writes one row for each chain to `chat_chain_check`: when, how many entries, and what was wrong.
   Every chain is read in every run. The row only sets the order, so editing it hides nothing.
4. Fails when any chain is broken or could not be read.

## What it needs on the worker

| Setting | Why |
| --- | --- |
| `AUDIT_VERIFY_DATABASE_URL` | the read-only login, the same as for the audit chain |
| `CRYPTO_KEY_PROVIDER` and its settings | to recompute the keyed seals |

Without either, the worker logs `job not scheduled` for `chat.chain-verification` with the reason,
and **nothing is verified**. The Helm chart does not give the worker the key store yet.

## Alerts

| Condition | Level |
| --- | --- |
| A log line with code `CHAT_CHAIN_FAILED` | Page |
| `pm.chat.chain.verify.failures` increases | Page |
| A log line with code `CHAT_CHAIN_UNREADABLE` | Ticket |
| The job has not succeeded for 26 hours (`pm.jobs.run.duration`) | Page |
| `CHAT_CHAIN_VERIFICATION_STOPPED` on several days in a row | Ticket: a run no longer finishes |

## A chain failed (`CHAT_CHAIN_FAILED`)

The line names the chain (`chainKind`, `chainId`), the fault and, where there is one, the first
broken entry (`chainNo`, `messageId`). It holds no word of any message.

| `fault` | Meaning |
| --- | --- |
| `body` | The text of an entry is not the text that was sealed |
| `chain` | The entry was changed, or moved to another place |
| `gap` | An entry is missing |
| `head` | Entries are missing from the end, or the chain's counters were changed |
| `order` | Messages are shown in another order than they were sealed |
| `state` | The message row shows another text, removal or edit mark than its newest entry |
| `message` | A message row disagrees with its chain, was moved to another, or stands beside it |
| `key` | An entry names a key the tenant does not hold |

1. Do not repair, delete or rewrite anything.
2. Treat it as a security incident: somebody or something wrote to the database past the
   application. Keep the database logs and the newest backup that predates the last good
   `checked_at` of this chain.
3. Compare the chain with that backup to see what changed.
4. The chain stays failed, and is reported every night, until the rows are as sealed.

After a restore from a backup the chains verify as they were at that moment.

## What is not detected

The seals are keyed, so nobody can change or invent an entry with database access alone. Not
found: the last messages removed together with their entries, by somebody who also moves the
chain's head and both counters back (that needs an anchor outside the database); a whole
conversation removed; and changes by somebody who holds the message key.

## Check by hand

```sql
select chain_kind, chain_id, checked_at, entries, fault, fault_chain_no
  from chat_chain_check
 where fault is not null;
```

## Before these features ship

- A retention purge that empties a text must teach the verifier to accept it, or every purged
  chain reports `body`.
- Rotating the message key needs the verifier to load keys by id; it knows one key per tenant.
