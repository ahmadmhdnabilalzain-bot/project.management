# @pm/api

NestJS (Fastify) modular-monolith API. Stack and rationale:
[ADR-0004](../../docs/decisions/0004-technology-stack-modular-monolith.md).
Setup, environment variables and troubleshooting:
[docs/development.md](../../docs/development.md).

## Run

```bash
pnpm --filter @pm/api dev       # watch mode (needs DATABASE_URL, see development.md)
pnpm --filter @pm/api build && pnpm --filter @pm/api start
```

## Test

```bash
pnpm --filter @pm/api test:unit         # no Docker
pnpm --filter @pm/api test:integration  # real Postgres via Testcontainers (needs Docker)
```

## Structure

```text
src/
  main.ts                 entry point: validate config, build the app, listen
  app.module.ts           root module; platform modules; feature modules go in modules/registry.ts
  bootstrap/              HTTP adapter and shared HTTP setup (request id, Swagger UI)
  config/                 the only place that reads process.env; Zod-validated
  platform/               cross-cutting infrastructure
    context/              AsyncLocalStorage request context (requestId, tenantId)
    database/             pool, Drizzle schema, withTenant, role-aware access
    errors/               DomainError and friends
    http/                 RFC 9457 filter, request ids, route decorator, Zod pipe
    logging/              pino JSON logging
    numbering/            NumberingService: the shared record-number allocator
  modules/<feature>/      one folder per feature: controller -> service -> repository
drizzle/                  forward-only SQL migrations (generated, reviewed)
test/                     HTTP-level tests and Testcontainers integration tests
```

## Adding a module

1. Add the route contract(s) to `packages/contracts` (`defineRoute`) and list them in `ALL_ROUTES`. The OpenAPI document and the route registration both come from it.
2. Create `src/modules/<feature>/` with `<feature>.controller.ts` (`@Route(contract)`), `<feature>.service.ts` and `<feature>.repository.ts`, and a `<feature>.module.ts`. Add the module to `src/modules/registry.ts`, never to `app.module.ts`.
3. Repositories reach tenant-owned tables only through `Database.withTenant(...)`.
4. Throw `DomainError` subclasses with a code from `PROBLEM_CODES`; the global filter turns them into problem+json.
5. Validate input with `ZodValidationPipe` and a schema from `@pm/contracts`.

## Record numbers

Every record that carries a human reference (`WIR-DXB123-0042`) gets it from `NumberingService.allocateNumber(tx, { projectId, series })`, never from a local sequence table (leader ruling R8). Call it inside the transaction that inserts the record, so a rollback also rolls the number back and the sequence has no gap. It returns `{ value, formatted }`: store `value` as `seq` and `formatted` as `ref`. The service takes no tenant argument (the tenant comes from `withScope`), never opens its own transaction, requires that transaction to be scoped to the project being numbered (a plain `withTenant`, or another project, is a caller bug and fails with `SCOPE_MISMATCH`, 500, before the counter is touched), and refuses a project that is unknown to the tenant (`404 NOT_FOUND`) or has no `projects.code` yet (`422 PROJECT_CODE_MISSING`). The counter row stays locked until the caller commits, so allocate in a fixed series order and, where you can, once per transaction: two transactions that take two series in opposite orders can deadlock. Series codes match `^[A-Z][A-Z0-9]{1,9}$`. Counters live in `record_number_counter` (table class WSH, `src/platform/database/table-classes.ts`).

## Keys and field encryption

`src/platform/crypto/` is the one place that touches key material. A record module never calls `node:crypto` for this. It injects `ColumnEncryption` and calls it **after** its own policy check, inside its own transaction.

```ts
// Seal a value into the bytea column. Generate the row id first: it is part of the binding.
const stored = await encryption.encryptText(tx, {
  subjectId: personId,
  text: passportNumber,
  binding: { table: 'person_document', column: 'number_enc', rowId: documentId },
});
// Read it back. The same binding must be passed, or decryption fails.
const number = await encryption.decryptText(tx, { envelope: stored, binding });
```

- **Key port** (`KeyPort`): `sign` and `publicKey` for Ed25519, `wrapDataKey` and `unwrapDataKey` for envelope encryption. A KMS adapter implements it later. Today's only adapter is the **development** one (`CRYPTO_KEY_PROVIDER=development`), which the production profile refuses. With no provider configured every call fails with reason `PROVIDER_NOT_CONFIGURED`.
- **Per-person data keys** (`PersonDataKeys`, table `person_data_key`, class TEN): keys per person record, created on first use, stored wrapped by the master key (there is no tenant-level key; tenant, person and key id are bound in the wrap context). A person has one current key and earlier versions. `rotate(tx, personId)` starts a new version: new writes use it, and older values stay readable because the envelope names its key. `rewrap(tx, personId)` moves a person's keys to the current master key after a master-key rotation (`CRYPTO_DEV_RETIRED_ROOT_KEYS` keeps the old root readable until then). `destroy(tx, personId)` is crypto-shredding for PDPL erasure: every version's wrapped key is removed, tombstones stay (one-way, enforced by a trigger), and everything sealed under them is unreadable. An erased person is never given a new key.
- **Envelope** (`field-envelope.ts`): AES-256-GCM, 96-bit random nonce per value, layout `version | key id | nonce | ciphertext | tag`. The associated data binds the value to its table, column and row id, so a ciphertext copied elsewhere fails. Every mismatch throws a `CryptoError` with a stable `reason`; nothing falls back.
- **Logs and spans**: key ids (`keyId`, `wrappingKeyId`) are logged. Key material and plaintext never are: the redaction list blanks `dataKey`, `wrappedKey`, `rootKey`, `plaintext` and similar fields, and no span attribute for them exists.
- **Where to look when it breaks:** `ENVELOPE_AUTHENTICATION_FAILED` in a log line names the table, column, row id and key id: the value was altered, or read from a different row than it was written to. `UNKNOWN_WRAPPING_KEY` means the process runs with a different root key than the one that wrapped the data key (after a rotation, list the old root in `CRYPTO_DEV_RETIRED_ROOT_KEYS`). `DATA_KEY_DESTROYED` means the person was erased. Malformed envelopes, unknown or destroyed keys and failed authentication all log at `error` with the table, column, row id and (when it has the shape of one) the key id.

## Where to look when it breaks

A process that exits with an `INSTALLATION_*` code refused its database: see [One installation, one tenant](../../docs/development.md#one-installation-one-tenant).

- A failing request: take its `requestId` (response header or problem body) and grep the logs.
- Startup failure: the message lists every invalid environment variable.
- A record cannot be numbered: the `NumberingError` `reason` (`PROJECT_NOT_FOUND`, `PROJECT_CODE_MISSING` (also the problem code), `INVALID_INPUT`) says why. The debug log line `Record number allocated` carries series, project id and value.
- `/api/ready` returns 503: the log line `Readiness check failed` carries the database error.
- `PrivilegedRuntimeRoleError` / `RuntimeRoleUnverifiedError` at startup: `DATABASE_URL` is not the restricted `pm_app` login, or the database did not answer.
- `Discarding a database connection in an unknown state`: a transaction did not end cleanly (`reason` says why). One is noise; a run of them points at a slow or unstable database.
- `COMMIT rolled the transaction back` (`TransactionRolledBackError`): code caught a failed statement inside a transaction and carried on; nothing was saved. The logged error's `query` and `cause` name the failed statement. Catch the error outside `withScope`/`withTenant`, or run the statement that may fail in a savepoint (`tx.transaction`).
