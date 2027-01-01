# @pm/policy

Pure RBAC and ABAC decision engine for the platform: `decide({ principal, permission, resource })`
returns `{ effect, visibility, reason, maskedFields }`. Deny by default. The catalogue, role grants
and party ceilings in `src/generated/` come from spec 01 through
`python3 scripts/gen_permission_catalogue.py`; never edit them by hand.

## Rules for callers

- **One discipline, one key.** `MEP`, `mep` and ` Mep ` are one discipline. `disciplineKey` gives
  the comparable form and `decide` uses it; whoever compares discipline codes does the same (in the
  API's queries: `platform/database/discipline-key.sql.ts`). Stored values stay as typed.
- **A3 and A4 fail closed.** A role that carries A3 (discipline) or A4 (location) needs a non-empty
  `disciplines` or `locationPrefixes` list on the assignment. `validateAssignment` rejects an
  assignment without one; `decide` denies it if one slips through. Wire it into the
  role-assignment write path in `apps/api/src/modules/tenancy` so no assignment is stored
  unvalidated; it has no production caller yet.
- **A5 needs `createdBy`.** For `create` actions on roles that carry A5, the resolver must set
  `resource.createdBy` to the acting user, or the decision denies with `NOT_OWNER`.
- **R-54 needs `makerUserIds`.** The maker-checker permissions deny unless the resolver sets
  `resource.makerUserIds` to the users who made the record. A checker who is a maker is denied.
- **A9 own crew** fails closed until crews exist (R2).
- Party ids are data. Party types may only narrow a class ceiling (`PARTY_TYPE_NARROWING`).
- Reason codes go to logs only. HTTP maps hidden to 404, deny on a visible record to 403, and a
  missing principal to 401.
