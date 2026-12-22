# Signatures

Design: `docs/design/digital-signatures-basic.md`. This folder holds slice S2, the seal keys.

## Seal keys

- One active Ed25519 key per tenant, named `seal.<tenant>.<epoch>` at the key port. The private half
  never leaves the provider. `signature_key` keeps every public half for good.
- To seal: `ensureActive(tenantId)` once, then in the signing transaction `lockActive(tx)` and
  `keyPort.sign(kid, sealMessage(digest))`. The lock stops a rotation retiring the key in between.
  `signedAt` of the seal is the one `lockActive` returns: the database clock, never the caller's.
- To verify: `find(tx, kid)`. It needs no key provider.

## Rotation and compromise

`pnpm --filter @pm/api keys:rotate-seal <tenant-uuid>` rotates a key older than twelve months, so
it can run on a schedule. No scheduler runs it yet.

| Flag                         | Effect                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--now`                      | Rotates whatever the key's age                                                                                 |
| `--compromised <kid> <time>` | Marks the key from that instant, and replaces it if it was active. Again with an earlier time moves it earlier |

A compromise is marked first and needs no key store. If the new key cannot be made then, nothing
can be sealed until the same command, or the scheduled run, makes it.

## Signing

`ChallengeService` fixes what a person is about to sign. `CommitService` turns the challenge into
a signature: in the signer's scope, one transaction writes the signed subject, the sealed event,
the private row and the `signature.created` audit event, and uses up the challenge. Its caller
passes what `StepUpCheck.require` returned for the request. `StepSignatureVerifier` is what the
workflow engine asks before a decision carries a signature: the actor's own, made for the company
they decide for, a signature (not an acknowledgement or a stamp) for that step, cycle and outcome
with an intent that fits the outcome, at most five minutes old (else `REFERENCE_INVALID`). No route calls these yet, and no
module registers a record to sign.

| Refusal                       | Cause                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `NOT_FOUND`                   | No such challenge for this person, company, session and project, or the record is gone |
| `STALE_VERSION` (409)         | The record changed since the challenge, or somebody else signed it at the same time    |
| `STEP_UP_REQUIRED`            | The sign-in is older than five minutes, too weak, or not in the tenant's audit chain   |
| `SIGNATURE_CHALLENGE_USED`    | The challenge made a signature already                                                 |
| `SIGNATURE_CHALLENGE_EXPIRED` | The challenge is older than five minutes                                               |
| `SIGNATURE_KEY_UNAVAILABLE`   | No active seal key, or the key store did not seal (see the cause). Nothing is recorded |

A failure of the signer's person key answers with that module's own code, not
`SIGNATURE_KEY_UNAVAILABLE`, and nothing is recorded either.

**Lock order of a decision.** The workflow instance and the record first, then the challenge, and
the tenant's audit lock last. So whoever calls `commit` for a step decision takes the engine's lock
on the instance before it: otherwise a recall at the same time can deadlock with the signer.

## Troubleshooting

| Symptom                                     | Cause and fix                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `KEY_STORE_DENIED` when a first key is made | The token's policy does not allow Ed25519 keys in `transit-signing` (`infra/key-store/policies/pm-person-data.hcl`) |
| `PROVIDER_NOT_CONFIGURED`                   | `CRYPTO_KEY_PROVIDER` is not set                                                                                    |
| `SIGNATURE_KEY_UNAVAILABLE`                 | No key yet, or a compromised key has no successor: run `--now`                                                      |
| `SEAL_KEY_NOT_REPLACED`                     | The mark is saved; the key store failed (the line before says how). Run the same command again                      |
| `No tenant with this id`                    | The id is wrong                                                                                                     |
