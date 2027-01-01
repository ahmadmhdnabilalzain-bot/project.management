# @pm/signature-core

The evidence core for basic digital signatures (slice S1 of `docs/design/digital-signatures-basic.md`,
build-plan row M03-1). Pure functions only: no database, network, clock, key storage, logger or
framework. Time is an input, and signing goes through a key port the caller passes in.

The NestJS `signatures` module (slices S2 to S6) adapts this package to storage, the policy service,
the audit writer and the real key port.

## What it provides

| Area                     | Exports                                                                                              | Design section |
| ------------------------ | ---------------------------------------------------------------------------------------------------- | -------------- |
| JSON canonicalisation    | `canonicalize`, `canonicalBytes` (RFC 8785 JCS, written here, see `src/canonical.ts` for why)        | 4.1            |
| Statement                | `buildStatement`, `parseStatement`, `safeParseStatement`, `canonicalStatementBytes`, `hashStatement` | 4.1, 9.4       |
| Intent texts (EN and AR) | `INTENT_TEXTS`, `latestIntentText`, `findIntentText`                                                 | 4.3            |
| Evidence envelope        | `buildEnvelope`, `parseEnvelope`, `hashEnvelope`, `evidenceDigest`, `hashChannelFields`              | 5.2            |
| Seal                     | `sealEnvelope`, `checkSeal`, `sealMessage`, `SealKeyPort`                                            | 5.2            |
| Verifier                 | `verifySignature` and its input and result types                                                     | 5.4            |
| Offline bundle           | `buildBundle`, `verifyBundle`, and the `pm-verify-bundle` command                                    | 5.4            |

### Build, seal, verify

```ts
import {
  buildStatement,
  hashStatement,
  buildEnvelope,
  sealEnvelope,
  verifySignature,
} from '@pm/signature-core';

const statement = buildStatement({
  kind: 'signature',
  /* ids, subject, signer, mark, signedAt */ intent: { code: 'approve_record', localeShown: 'en' },
});
const envelope = buildEnvelope({
  statementSha256: hashStatement(statement),
  /* auth, channelSha256, columnsHmac, prevEvidenceSha256 */ keyId,
});
const { evidenceSha256, sealSignature } = await sealEnvelope(keyPort, envelope);
// Store statement, envelope, evidenceSha256 and sealSignature; later:
const result = verifySignature({
  statement,
  envelope,
  evidenceSha256,
  sealSignature /* lookups */,
});
```

`buildStatement` fills the intent texts from the registry (the client never supplies them), sorts the
attachment manifest, and parses the result strictly, so everything it returns passes `parseStatement`.
Builders throw `SignatureCoreError` with a stable `code` for programmer errors (`STATEMENT_INVALID`,
`ENVELOPE_INVALID`, `INTENT_UNKNOWN`, `CANONICALIZATION_FAILED`, `SEAL_SIGNING_FAILED`,
`BUNDLE_INVALID`, `LOOKUP_VALUE_INVALID` for an `ok` lookup value of the wrong shape).

### The verifier never throws for bad evidence

Verdicts rank `invalid`, `revoked`, `superseded`, `indeterminate`, `valid`: the first that applies wins.

`verifySignature` takes every database and storage lookup as an input (`Lookup<T>` is `ok`,
`unavailable` or `skipped`), reports **every** failing finding, and returns a verdict:

| Verdict                  | Meaning                                                                     |
| ------------------------ | --------------------------------------------------------------------------- |
| `valid`                  | No integrity finding, no revocation, no newer version                       |
| `revoked` / `superseded` | No integrity finding, and the lifecycle says so, even if a step did not run |
| `invalid`                | At least one `integrity` finding                                            |
| `indeterminate`          | No integrity finding, but a step did not run (`unavailable` or `skipped`)   |

Finding codes are in `FINDING_CODES`. A private value given as `withheld` (erased, or another
company's) is reported and does not lower the verdict. `ATTACHMENTS_ADDED_AFTER` is `informational` and never makes a
signature invalid. `skippedSteps` lists steps the caller could not run (an offline bundle skips the
column HMACs, the audit anchor, the stored snapshot, the attachments and the rendition), and the
informational `STEP_NOT_CHECKED` finding names every step that did not run, marked `skipped` or
`unavailable`. A step that did not run never adds up to
`valid`. A value the types do not allow (an unknown lookup status, key status, anchor verdict or
required level) fails closed in the same way.

A chain link is `{ envelope }`, newest first: the stored envelope of each earlier signature on the
record. The verifier hashes it and reads its predecessor from it, so a link cannot be dropped, moved
or rewritten.

### Offline bundle

```sh
pnpm --filter @pm/signature-core build
node packages/signature-core/dist/cli.js evidence-bundle.json --trust trust.json
# exit 0 valid, 1 not valid, 2 usage, 3 indeterminate (nothing failed, but not everything could be checked)
```

An earlier signature of another company is a `withheld` link: its digest is proven where a later
envelope points to it. Its company name, time and place, and everything behind it, are claims of
whoever made the bundle, and the verifier says `CHAIN_LINK_WITHHELD`. Proving them offline needs the
platform to seal the withheld facts, which the bundle format does not do yet.

It checks integrity, the chain and the seal against a **pinned trusted key set** that the verifier obtains out of
band (`--trust`, JSON `{ keys: [{ kid, publicKey, status, retiredAt, compromisedAt }], requirement: { levelMin, acrMin } }`, where the requirement is the template minimum the verifier demands). Keys, key status,
the requirement and the anchor verdict are claims by whoever made it, so they are ignored: a bundle
forged with its own key fails as `KEY_UNKNOWN` or `SEAL_INVALID`, and the anchor step is reported as
skipped, so **a good bundle is `indeterminate`, not `valid`** (exit 3).
A signature under a compromised key is `invalid` offline: its sealed
time could be backdated, and only the audit anchor can confirm it. It does not prove live revocation (`LIVE_STATUS_NOT_CHECKED`). The bundle holds the statement
verbatim, including `subject.ref`, so the export endpoint must gate it by the subject record's
visibility.

## Decisions to know before changing anything

- **Bytes are the contract.** `fixtures/golden-vectors.json` pins statement bytes, envelope bytes,
  hashes, the seal message and a real Ed25519 signature. A change that alters any byte fails
  `golden.test.ts`. Treat that failure as a breaking change to stored evidence, not as a snapshot to refresh.
- **Intent texts are versioned data.** `fixtures/intent-texts.lock.json` pins each (code, version) to a
  text hash. To change a text, add a new version; never edit one.
- **Seal message.** Ed25519 over the bytes `pm.signature.v1`, a zero byte, then the 32 raw digest
  bytes of `evidenceSha256` (not its hex text). The signature is the raw 64 bytes of RFC 8032; any
  other length is refused. Public keys are OKP JWKs (RFC 8037).
- **camelCase everywhere**, including the envelope (RULINGS R1). The design text writes the envelope in
  snake_case; the golden vectors fix the camelCase names.
- **Canonical forms are enforced, not repaired.** Lowercase UUIDs and hex, `YYYY-MM-DDTHH:mm:ss.sssZ`
  instants, NFC strings and integer-only numbers are rejected when wrong, never rewritten.
- **Dependencies:** `zod` (already used across the repo) and `node:crypto`. No JCS or crypto library.

## Fixtures

```sh
pnpm --filter @pm/signature-core build
node packages/signature-core/scripts/generate-fixtures.mjs intents   # append lock entries for new intent texts
node packages/signature-core/scripts/generate-fixtures.mjs golden    # refuses to overwrite; delete the file on purpose first
```

The golden key is generated for the run and its private half is discarded: only the public key and the
signatures are committed.

## Run and debug

```sh
pnpm --filter @pm/signature-core lint
pnpm --filter @pm/signature-core typecheck
pnpm --filter @pm/signature-core test          # add --coverage for the report
pnpm --filter @pm/signature-core build
```

Where to look when something breaks:

| Symptom                                   | First check                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `STATEMENT_HASH_MISMATCH`                 | Did a stored field change, or did the canonicaliser change? Run `golden.test.ts`          |
| `SEAL_INVALID` with `SIGNATURE_MALFORMED` | The key port returned DER instead of the raw 64-byte form (r then s)                      |
| `SEAL_INVALID` with `SIGNATURE_MISMATCH`  | Wrong key id, or the port signed without the domain prefix (see `sealMessage`)            |
| `CANONICALIZATION_FAILED`                 | The error text names the path: `undefined`, a float NaN, a lone surrogate or deep nesting |
| `intents.test.ts` fails                   | A text was edited without a new version                                                   |
