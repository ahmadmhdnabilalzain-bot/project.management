# Authority approvals (slice AA-1)

Derives a project's authority requirements (approvals, NOCs, permits, certificates) from the rule pack
and stores them in `authority_requirements` (class WSH). Design:
`docs/design/authority-approvals-and-inspections.md` §2.3, §2.4 and §12. Rule packs: ADR-0006.

## What is here

| File | Job |
| --- | --- |
| `authority-requirements.schema.ts` | The table, its constraints and its WSH policy. Migration `0010`. |
| `authority-requirement.repository.ts` | The only code that reads or writes the table. Never deletes. |
| `authority-requirement.generator.ts` | Loads the entries in force, plans (pure `@pm/rules`), numbers and writes in the caller's transaction. |
| `refresh-requirements.job.ts` | Opens a transaction scoped to the project and calls the generator. |
| `requirement-evidence.ts` | Port: which requirements have evidence. `NoEvidenceRecordedYet` until AA-2. |
| `authority-approvals.module.ts` | Wiring. The demo pack loads outside production, nothing loads in production. |

The pure logic (key families, entry schema, pack validation, predicates, the plan) is in
`packages/rules/src/authority/`, so it is testable without a database.

## Run and test

```bash
pnpm --filter @pm/rules test
pnpm --filter @pm/api test:unit
pnpm --filter @pm/api test:integration   # needs Docker (Testcontainers)
```

## When it breaks

- **No rows after a refresh:** the result has `rulesInForce: 0`. No pack covers the jurisdiction on that
  day. Check the project's jurisdiction and the pack's `effective_from`. Production loads no pack yet.
- **`RULE_PACK_UNVERIFIED`:** a production registry met a pack with an unverified source. The demo pack
  is always unverified. That is the guard working.
- **`AUTHORITY_REQUIREMENT_RULE_INVALID <key>`:** a loaded entry does not match the requirement shape.
  Validate the pack with `validateAuthorityPack` and fix the entry it names.
- **`PROJECT_CODE_MISSING` from numbering:** the project has no code. The whole run rolled back.
- **A duplicate key error on `authority_requirements_key_uq`:** two runs raced without the lock. The
  generator takes `pg_advisory_xact_lock` per project, so this should not happen. Check the caller.
- **Log line `Authority requirements refreshed`:** carries the counts and the ids only.

## Not here yet

The tenant's private requirements (`authority_tenant_requirements`), the waiver and acceptance columns,
documents, gates, the real Dubai and Sharjah packs, and the triggers (rule pack published, participants
joining or leaving, a project attribute changing) arrive in later slices.
