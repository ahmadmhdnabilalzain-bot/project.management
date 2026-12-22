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

## Troubleshooting

| Symptom                                     | Cause and fix                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `KEY_STORE_DENIED` when a first key is made | The token's policy does not allow Ed25519 keys in `transit-signing` (`infra/key-store/policies/pm-person-data.hcl`) |
| `PROVIDER_NOT_CONFIGURED`                   | `CRYPTO_KEY_PROVIDER` is not set                                                                                    |
| `SIGNATURE_KEY_UNAVAILABLE`                 | No key yet, or a compromised key has no successor: run `--now`                                                      |
| `SEAL_KEY_NOT_REPLACED`                     | The mark is saved; the key store failed (the line before says how). Run the same command again                      |
| `No tenant with this id`                    | The id is wrong                                                                                                     |
