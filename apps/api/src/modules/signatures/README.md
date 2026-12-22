# Signatures

Design: `docs/design/digital-signatures-basic.md`. This folder holds slice S2, the seal keys.

## Seal keys

- One active Ed25519 key per tenant, named `seal.<tenant>.<epoch>` at the key port. The private half
  never leaves the provider. `signature_key` keeps every public half for good.
- To seal: `ensureActive(tenantId)` once, then in the signing transaction `lockActive(tx)` and
  `keyPort.sign(kid, sealMessage(digest))`. The lock stops a rotation retiring the key in between.
- To verify: `find(tx, kid)`. It needs no key provider.

## Rotation and compromise

`pnpm --filter @pm/api keys:rotate-seal <tenant-uuid>` rotates a key older than twelve months, so
it can run on a schedule. No scheduler runs it yet.

| Flag | Effect |
| --- | --- |
| `--now` | Rotates whatever the key's age |
| `--compromised <kid> <time>` | Marks the key from that instant, and replaces it if it was active |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `KEY_STORE_DENIED` when a first key is made | The token's policy does not allow Ed25519 keys in `transit-signing` (`infra/key-store/policies/pm-person-data.hcl`) |
| `PROVIDER_NOT_CONFIGURED` | `CRYPTO_KEY_PROVIDER` is not set |
| `The tenant has no active seal key` | A row was changed by hand: run `--now` |
