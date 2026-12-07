# 0005. Multi-tenancy, access control and data residency

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-020, L-023 and L-026

## Context

This is multi-tenant SaaS (L-020). Unlike typical SaaS, a construction
project is shared by several companies: developer, consultant, main
contractor and subcontractors. All of them approve, reject and monitor on
the same records (L-023). Every site person except labourers needs access
scoped by role and context (L-026). Customers expect UAE data residency, and
labour records hold sensitive personal data (passports, Emirates ID, wages)
covered by the UAE PDPL (Federal Decree-Law No. 45 of 2021).

## Decision

**Tenancy model.**

- A **tenant** is a subscribing company account. Every tenant-owned row carries `tenant_id`.
- A **project is hosted by one tenant**. In R1 that is usually the main contractor or the developer. Other organisations join the project as **participants** with a party type (developer, consultant, contractor, subcontractor, supplier).
- **Users are global identities** (one login) with memberships in organisations and project memberships with roles. One person can work across several companies' projects without separate accounts.
- **Isolation:** Postgres row-level security filters every tenant-owned table by `tenant_id = current_setting('app.tenant_id')`. The API sets this per request, inside the transaction, only after resolving the target project and checking the caller's membership. A guest participant acts inside the host tenant's context for that project only. Integration tests prove one tenant can't read another's rows.

**Authorisation model (L-026): RBAC for actions, ABAC for scope.**

- **Roles** grant actions: a permission catalogue of `resource:action` entries (for example `rfi:submit`, `submittal:approve`, `ipc:certify`, `wage:view`). Roles are templates per party type that tenants can customise.
- **Attribute conditions** narrow where a permission applies:
  - project membership;
  - party and organisation (a subcontractor sees only its own packages);
  - discipline or trade (an MEP engineer acts on MEP submittals);
  - location scope (zones or buildings assigned);
  - record ownership;
  - workflow state (a reviewer acts only when the record is in review and assigned to them);
  - sensitivity level (for example, personal-data and commercial fields).
- **Field-level controls** hide or mask sensitive fields such as wages, passport numbers and rates, based on permissions.
- **Deny by default.** Every API handler declares its required permission, and a single policy service evaluates permission plus conditions. There are no ad-hoc checks in controllers, and a lint rule or test asserts that every route declares a policy.
- **Labourers are not users.** They are personnel records managed by authorised staff. Kiosk, QR or biometric touchpoints record attendance and sign-offs against the worker record without a login.
- **Audit:** every authorisation-relevant action (grant, revoke, approve, view of sensitive data) is written to the immutable audit log.

**Data residency and protection.**

- All customer data, including backups, logs and file storage, lives in a UAE cloud region. The provider is chosen in the hosting ADR.
- Identity documents and other sensitive personal data get application-level field encryption with keys in a managed KMS, and access to them is logged.
- Processing outside the UAE (for example, AI model calls under ADR-0008) needs explicit tenant opt-in and a documented legal basis.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Database per tenant | Strongest isolation | Cross-company projects become cross-database joins, and the operational cost grows per tenant | Shared projects are core |
| Schema per tenant | Good isolation | Same cross-company problem, and migrations multiply | Same |
| App-level filtering only, no RLS | Simple | One missed `WHERE` leaks data across tenants | RLS is defence in depth |
| Pure RBAC | Simple | Can't express "MEP submittals in Tower B assigned to me" | Fails L-026 |

## Consequences

- **Positive:** one model covers single-company and multi-party projects. Isolation is enforced by the database. Access rules are central, testable and auditable.
- **Negative:** policy evaluation adds complexity and must be fast (cache resolved permissions per request), and RLS needs care with connection pooling (set the tenant per transaction).
- **Follow-ups:** the platform-core spec (01) defines the permission catalogue and the default role templates per party. Phase 3 implements the policy service with exhaustive tests.
- **Revisit when:** a tenant needs dedicated infrastructure (an enterprise or government tier). That would add a dedicated-deployment option, not a model change.
