# Tenant onboarding and host administration: technical design

**2026-12-22: the operator routes and `operator_*` permissions in this document are stopped (RULINGS section 13, L-059).**

- **Status:** Draft, for leader review. Written by a worker session for the leading session.
- **Date:** 2026-12-07
- **Ledger:** L-020 (multi-tenant SaaS), L-023 (all parties), L-026 (RBAC plus ABAC), L-031 (hosting per client), L-038 (each project is a different set of accounts), L-039 (subcontract money hidden), L-040 (authorities are record-only), L-042 (scope ends at handover), L-043 (the host is the consultant or the project owner).
- **Builds on:** ADR-0005 and its Amendments 1 to 3 (PR #42), ADR-0005 Amendment 4 and `docs/product/PARTIES.md` (PR #62, party classes and types), ADR-0011 (browser sessions, merged), ADR-0012 (deployment targets, PR #52), ADR-0013 (outbox, PR #52), `docs/security/threat-model.md`, `docs/security/government-compliance.md`, spec 01 sections 3 to 5 and 8.1.
- **Merged code wins.** The API core is in PR #78 (`apps/api/drizzle/0000` to `0004`, `apps/api/src/modules/tenancy/`). Where this design and that code differ on a name or a shape, the code is right and this design follows it (leader review of PR #70).
- **Not covered here:** retention and deletion rules (ADR-0019, written in parallel), the demo persona entry (a separate design, L-041), the digital stamp and signatory detail (the digital signatures session), residents, buyers, tenants of units and facility management (L-042).
- **Names marked "assumed"** (table, column and function names for code that is not merged yet) are my reading of the leader rulings. Names that exist in PR #78 are used as merged (`user_invitations`, `register_identity_tenant`, `unregister_identity_tenant`, `tenants_for_identity`, `STALE_VERSION`, `INVITATION_INVALID`). The rest are listed in section 17.

> **Narrowed by L-059 (2026-12-21).** Each client has its own installation, with one tenant. The operator plane for many clients and sign-in across several hosts are not built. The first administrator, the organisation directory and guest invitations stay. See `docs/design/RULINGS.md` §13.
>
> **Not built:** the operator plane, its realm, routes, console, permissions and break-glass flow (sections 2 to 4, 10.3, 11.1 and slice S7), sign-in across hosts (section 8), and suspension or deletion of one tenant beside others (section 9.1 and 9.2). Export and hand-back of a client's data stay. The first administrator is created by a deployment job, and creating a second tenant is refused. This note prevails over the text below.

## 1. Summary

This design turns the leader's rulings into one onboarding path:

1. A **platform operator** (a person on a separate operator plane) provisions a **tenant** for a **host**. The host is the project owner or developer, or a consultant (including a PMC), with the exact types listed in 3.5, and nobody else (L-043, L-045). Provisioning writes the registry row, the tenant defaults, the first admin's user row (unlinked) and one first-admin invitation, in a way that can be repeated safely.
2. The first admin **accepts an invitation**: a single-use token bound to one tenant and one user row, a second-channel code, a signed-in identity and a fresh MFA. Acceptance is the only way a login is linked to a tenant user (ADR-0005 Amendment 1, ADR-0011 D7). The link and the `identity_tenant` row are written in one transaction.
3. The host admin sets up the **organisation directory**, creates **projects** and **invites the other parties** by party type from the catalogue in PR #62. Guests join the host's project. They never host one.
4. One person can hold **one identity and one user row in each host tenant**. The project picker (ADR-0011) lists all of an identity's projects across tenants without any read across tenants.
5. A tenant leaves through **suspend, read-only, export, retain and delete** states. Export goes through the policy service as a principal, never as a table dump, so a host cannot export what its role cannot see.
6. Operators have **no standing access to tenant data**. Break-glass is time-boxed, consented, four-eyes and audited on both sides.

### 1.1 Decisions made in this design

| ID | Decision | Section |
| --- | --- | --- |
| TO-D1 | Tenants are provisioned by operators only. There is no public sign-up for a tenant. Spec 01 section 8.1 steps 1 and 2 (self sign-up) must change | 3 |
| TO-D2 | Operators use a separate Keycloak realm, a separate origin, a separate session cookie and a separate login role (`pm_operator`, assumed) that has no table grants, only `EXECUTE` on narrow functions. The registry functions are owned by a NOLOGIN role `pm_registry`, the same pattern as `pm_search_writer` | 4 |
| TO-D3 | An invitation token is `<tenantId>.<secret>`, as merged (`InvitationTokens`). The server sets the tenant context from the token before it looks anything up, so no extra global table or cross-tenant lookup is needed | 6.2 |
| TO-D4 | The secret is 32 random bytes and only its SHA-256 is stored. The raw token waits for the mail worker in a short-lived delivery row, encrypted under the key port. It is in no outbox payload, event or log | 6.2 |
| TO-D5 | The first-admin invitation also needs a code that the operator passes to the customer on another channel | 6.4 |
| TO-D6 | The host rule (the types in 3.5) is enforced in four layers: schema, service, a database check on the registry and a database check on the host participant | 3.5 |
| TO-D7 | Export and offboarding run through the policy service per organisation. A guest organisation exports its own party data itself | 9.3 |
| TO-D8 | Support access to a tenant is an `operator_access_grant`, a tenant-scoped row that the tenant admin can see and revoke | 4.3 |

## 2. Actors and planes

| Actor | Plane | Identity provider | What they can do | What they cannot do |
| --- | --- | --- | --- | --- |
| **Platform operator** | Operator plane | Operator realm (`pm-operator`, assumed) | Provision, suspend, reinstate and offboard tenants. Re-issue a first-admin invitation. Request break-glass | Read tenant rows. Act as a tenant user without a grant. Appear in a tenant's user list |
| **Host admin** (tenant admin) | Tenant plane | Platform realm | Everything in section 10 inside one tenant: organisations, users, invitations, projects, participants, policy | Provision or delete the tenant. See another tenant. See rows its role cannot see, such as a guest's party-private data |
| **Project admin** | Tenant plane | Platform realm | Create and run projects they hold `project:admin` on. Invite participants | Administer users outside their project scope |
| **Organisation admin** (guest or host side) | Tenant plane | Platform realm | Invite and manage their own organisation's users within the allowed role set (T-03) | Invite into another organisation. Grant a permission they do not hold |
| **Invitee** | Identity level | Platform realm | Preview and accept one invitation | Anything else before acceptance |
| **Record-only party** | None | None | Exists as an organisation and participant row so records can name it | Log in. Receive an invitation (L-040) |

**Deployment cases (owner question g is still open).** The design works for both and states what each exposes in section 5.

- **Case A, we operate the deployment** for the host. Our operators hold the infrastructure roles.
- **Case B, the host operates the deployment** (the host's IT, in its own cloud or data centre). The host's staff hold the infrastructure roles. Our staff have no standing access (ADR-0012 support rule).

In both cases the operator plane exists inside the deployment. In case B it is operated by the host's deployment operators, and our support staff appear in it only through break-glass.

## 3. Tenant provisioning by the platform operator

### 3.1 Input

`POST /operator/v1/tenants` (operator plane, section 11.1). The body is a strict zod schema in `packages/contracts`:

| Field | Rule |
| --- | --- |
| `slug` | 3 to 40 characters of `a-z`, `0-9`, `-`. Unique in the registry. Used in logs and the operator console only. Never a tenant discriminator in a request |
| `legalName.en`, `legalName.ar` | Required. 1 to 200 characters |
| `hostPartyType` | One of the host party types (3.5) |
| `tradeLicenceNo`, `emirate`, `licenceExpiry` | Required for the host organisation. `(emirate, tradeLicenceNo)` is a lookup key inside this tenant only |
| `defaultLocale` | `ar` or `en`. Default `en` |
| `defaultEmirateProfile`, `enabledJurisdictions[]` | Rule-pack selection (3.4). Federal is always on |
| `retentionYears` | Default 10 (spec 01 NFR table). Can only be raised later |
| `dataClassificationLabel` | Optional, from the Dubai levels once the ADR for GOV-04 exists. Free text is not allowed |
| `deploymentProfile`, `dataRegion` | Must equal this deployment's configuration (3.3). The operator cannot choose a different one |
| `firstAdmin.email`, `firstAdmin.displayName` | Required. The e-mail is personal data. It is stored encrypted on the invitation and erased after use (6.1) |
| `verificationRef` | A reference to the evidence the operator checked: the signed order form and the trade licence. A reference only, never a document |
| `idempotencyKey` | Header `Idempotency-Key`, a UUID chosen by the caller |

### 3.2 Steps

Provisioning is three transactions, because the registry write and the tenant-scoped writes use different database roles. Each step is repeatable.

```mermaid
sequenceDiagram
    autonumber
    participant Op as Operator (operator plane)
    participant API as API (operator pool, pm_operator)
    participant REG as Registry functions
    participant TX as Tenant transaction (app pool, pm_app)
    participant OB as Outbox
    Op->>API: POST /operator/v1/tenants + Idempotency-Key
    API->>API: guard: operator session, permission, step-up, validation
    API->>REG: registry_create_tenant(slug, name, host_class, profile, region, key_hash)
    REG-->>API: tenant_id, created (false on a repeat)
    Note over API,REG: Transaction A commits. Registry status provisioning, setup_state created
    API->>TX: withTenant(tenant_id): seed defaults, host organisation, first admin user, invitation
    TX->>OB: tenant.provisioned.v1, invitation.issued.v1 (same transaction)
    Note over TX: Transaction B commits. Audit event tenant.provisioned written in it
    API->>REG: registry_set_status active, setup_state admin_invited
    REG-->>API: ok (transaction C)
    API-->>Op: 201 tenant id, invitation id, one-time out-of-band code
```

1. **Transaction A, registry.** `registry_create_tenant` (assumed) is a `SECURITY DEFINER` function with a pinned `search_path = pg_catalog, pg_temp`, `EXECUTE` revoked from `PUBLIC` and granted to `pm_operator` only. It is **owned by the NOLOGIN role `pm_registry`**, and `tenants` gets `INSERT` and `UPDATE` policies `TO pm_registry` only, the `pm_search_writer` pattern. No `FORCE ROW LEVEL SECURITY` exception is added, and `pm_app` cannot write the registry. Any change to `pm_app`'s `SELECT` on `tenants` is a named migration (12.1). It takes **no tenant argument**: it generates the id, because the tenant does not exist yet. It is the only registry function that creates a row. Every later registry function reads the tenant from `app.tenant_id` and raises if it is null, as Amendment 1 requires. The row starts as `provisioning`. It is idempotent on `slug`: a repeat for a `provisioning` row with the same slug and the same operator reference returns that row, and any other repeat is `422 TENANT_SLUG_TAKEN`. Repeats of the whole request are handled by the platform idempotency store (3.3), not by a column.
2. **Transaction B, tenant-scoped.** The service calls `withTenant(tenantId)` on the app pool. It inserts, in one transaction:
   - the `tenant_profile` row (3.6);
   - the tenant-owned `organisation` row (`tenant_owned = true`, kind `company`) with the licence data;
   - the system role set from the party templates (spec 01 3.4), the Tenant admin role and the Read-only auditor role;
   - default calendars from the holiday pack of the chosen emirate, the numbering defaults and the notification defaults;
   - the first admin's `users` row (`status = invited`, `identity_id` null), the membership and the `tenant_admin` role assignment;
   - the `invitation` row of purpose `first_admin` with its out-of-band code hash (6.4);
   - the audit event and the two outbox events, in the same transaction (ADR-0013).
3. **Transaction C, registry.** `registry_set_status('active')` (with the setup state) on the operator pool inside a transaction that sets `app.tenant_id`. `registry_set_status` is a registered `SECURITY DEFINER` function with mutation tests (a fitness-registry entry, section 12.1). It can write the audit and outbox rows because of the two `TO pm_registry` insert policies in 12.4. A mutation test removes each policy or its tenant check and asserts that the status change fails. **It writes the tenant's audit row and its outbox row in the same transaction as the status change**, so a status change can never exist without its audit trail and event. While a tenant is `provisioning`, accepting any invitation of that tenant returns the same uniform `422 INVITATION_INVALID` as any invalid invitation.

### 3.3 Idempotency and failure

**One store.** Provisioning uses the **one platform idempotency store** defined by the API conventions (R6), not its own column. That store keys a record by `(tenant, user, method, route template, key)` and keeps the request body hash and the stored response. The pre-tenant operator route has no tenant, so this design **extends the store with a reserved operator scope**: the key is `(operator_id, method, route template, key)` in the same store, with the same retention, the same body-hash rule and the same race handling, and the operator scope can never match a tenant scope. Every `Idempotency-Key` mentioned for the tenant routes (7.3, section 11) uses the same store with the ordinary tenant scope.

**Replay order.** Authenticate, then authorise, then replay, then state checks. An unauthenticated or unauthorised caller never sees a stored response, and a replay does not re-run state checks that could now fail. **Only 2xx responses are stored.** A failed attempt (a `4xx` or `5xx`) is not stored, so a retry runs again. That is what lets a request resume after a crash between transactions A and B (below).

- **Same key, same body, after a stored 2xx:** the stored response is replayed (`200`) with the same tenant and invitation ids. The out-of-band code is not shown again. A new code needs the re-issue action (`POST /operator/v1/tenants/:tenantId/first-admin-invitation`), which rotates the token and the code and is audited.
- **Same key, different body hash:** `422 IDEMPOTENCY_KEY_REUSED` (store rule).
- **Two concurrent requests with one key:** the loser gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`.
- **A crash after A and before B:** the registry row stays `provisioning`. A repeat with the same key finds no stored response (nothing was stored), re-enters, finds the `provisioning` row by slug and resumes at B. B is idempotent because every insert is keyed (`ON CONFLICT DO NOTHING` on the natural key) and a finished B is detected by the `tenant_profile` row.
- **A tenant stuck in `provisioning` for more than 24 hours** is flagged on the operator console. An operator marks it `abandoned` (nothing to delete: no tenant data was committed) or resumes it.
- **A tenant whose first admin has not accepted after 30 days** is flagged for the operator. Nothing is deleted automatically.
- **Deployment profile check.** `registry_create_tenant` refuses a `deploymentProfile` different from the deployment's validated `DEPLOYMENT_PROFILE` (`422 DEPLOYMENT_PROFILE_MISMATCH`). The production profile requires `dataRegion` to be in the deployment's configured UAE region list (ADR-0012, the `ST-20` pattern). This is the only place the profile matters to onboarding. There is **no demo branch** in this module (3.7).
- **Data region is immutable.** Moving a tenant between regions is an administrative migration, not an edit.

### 3.4 Rule-pack selection (ADR-0006)

Rule packs are platform data, not tenant data. A tenant cannot edit them (`rulepack:admin` is platform-only). Provisioning therefore records only a **selection**:

- `tenant_profile.enabled_jurisdictions` holds the jurisdictions the tenant works in (Federal is implicit, then emirates and free zones such as DDA or Trakhees).
- `tenant_profile.default_emirate_profile` is the default for new projects. Each project picks one emirate profile from the enabled set (spec 01 4.3), and a building may override it for a free zone.
- Provisioning refuses a jurisdiction that has no pack installed in this deployment (`422 RULE_PACK_UNAVAILABLE`). A pack that exists but has unverified entries is allowed, and the modules show their own "pending verification" state.
- **No pack version is pinned at tenant level.** Calculated records store the `rule_pack_version` they used (glossary C-26, spec 01 4.2). Adding a jurisdiction later is a tenant-admin action (`tenant:admin`), audited.

### 3.5 Who may host (L-043)

Only an organisation of one of four party types can have a tenant and host a project. The owner's rulings: L-043, "either the consultant or the owner of the project", and L-045, the customer and host is **the investor or a consultant**, where the investor is the owner and the owner and the developer are one party type (PARTIES.md in PR #62 merges them). The allowed host types are the owner (`developer`), the PMC (`pmc`), the main (lead) consultant (`lead_consultant`) and an MEP consultant that the owner appoints directly. **The PQS (`cost_consultant`) and any contractor are not hosts.** Type ids are those of PARTIES.md in PR #62.

| Class | Host party types allowed | Not allowed |
| --- | --- | --- |
| `developer` | `developer` (the owner, who is also the developer: one type), `pmc` | `cost_consultant` (the PQS) |
| `consultant` | `lead_consultant` (the main consultant), and a `design_subconsultant` with specialism `mep` **that the owner appoints directly** (`appointed_by` is the owner's participant) | `supervision_consultant`, every other `design_subconsultant` and any `design_subconsultant` appointed by a lead consultant |
| every other class (`contractor`, `subcontractor`, `supplier`, `verifier`, `financier`, `authority`, `operator`) | none | All of them. They are guests |

Enforced in four layers, so that one missed check cannot let a contractor host:

1. **Schema.** `hostPartyType` is an enum of the four allowed types (`developer`, `pmc`, `lead_consultant`, `design_subconsultant`). For `design_subconsultant` the request must also carry `specialism = mep` and name the appointing owner organisation. Anything else is `422 HOST_PARTY_NOT_ALLOWED`.
2. **Service.** Provisioning and project creation derive the class from the party catalogue (never from the request) and refuse outside the table above.
3. **Registry.** `tenants.host_class` has `CHECK (host_class IN ('developer','consultant'))` (the coarse class) and `tenants.host_party_type` (assumed) has `CHECK (host_party_type IN ('developer','pmc','lead_consultant','design_subconsultant'))`, both set once at provisioning. Changing it is an operator action with a new `verificationRef`, a second operator and an audit event.
4. **Project.** `participant` gains `is_host boolean` (assumed). A partial unique index allows one host participant per project. A check makes `is_host` require one of the four host types, and for `design_subconsultant` a `specialism` of `mep` and an `appointed_by_participant_id` that is a `developer` participant. When the host is an MEP consultant, project creation also creates the owner as a guest participant in the same transaction (the owner is then invited as in 7.3). A project cannot be created without its host participant (they are inserted in the same transaction).

**Why the registry is operator-verified.** A contractor could type "developer" into a form. Self-declaration is therefore never enough: the operator checks the order form and the trade licence and records the reference. If the host is a consultant acting for an owner, the owner appears as a guest participant of class `developer` once the host invites it.

### 3.6 Defaults and the tenant profile

`tenant_profile` (assumed, class TEN, exactly one row per tenant):

| Column | Meaning |
| --- | --- |
| `default_locale`, `timezone` | UI defaults. Timezone defaults to the emirate's |
| `enabled_jurisdictions`, `default_emirate_profile` | 3.4 |
| `retention_years` | Raise-only |
| `classification_label` | Optional government label (GOV-04, to be mapped by the data-classification ADR) |
| `operator_access_policy` | `consent_required` (default) or `consent_and_notice`. A government tenant can also set `no_emergency_override` (4.3) |
| `invitation_policy` | Defaults in 6.1: lifetime, email binding, step-up level per purpose |
| `outside_uae_processing_opt_in`, `legal_basis_ref` | Off by default. ADR-0005 and ADR-0008 require explicit opt-in |
| `first_admin_accepted_at` | Set when the first admin accepts |

### 3.7 Separation from the demo entry (L-041)

The demo persona entry is a different design and a different module. The rules that keep them apart:

- Onboarding has **no flag, branch or helper** shared with the demo entry. The only profile-dependent rule is the check in 3.3, and it rejects, it does not switch behaviour.
- In a deployment with `DEPLOYMENT_PROFILE=demo` the operator plane is **not mounted**. Demo tenants come from seed data owned by the demo design. The demo entry endpoints are refused by the server in production (their rule, not this module's).
- A dependency rule (dependency-cruiser) forbids imports between the tenancy onboarding module and the demo module in both directions. A test fails the build if either appears.

## 4. Operator access and break-glass

### 4.1 Separation from tenant data

| Layer | Control |
| --- | --- |
| Identity | A separate Keycloak realm for operators. Operators are never users of the platform realm, so an operator cannot be invited into a tenant. Phishing-resistant MFA (WebAuthn) is required |
| Network | A separate hostname. In production it is reachable only from the operator network. No tenant-facing page links to it |
| Session | A separate BFF session with its own cookie name (`__Host-pm_op_sid`, assumed), its own store key prefix and a 15-minute idle timeout. It reuses the ADR-0011 module, not its state |
| Guard | A separate guard on `/operator/v1/**`. The tenant guard rejects operator sessions and the operator guard rejects tenant sessions (ADR-0011 D8 pattern: one guard, two credential paths, no confusion) |
| Database | A separate pool with login role `pm_operator` (assumed). It is created with SQL, has `NOBYPASSRLS`, owns nothing and has **no table grants**. It holds `EXECUTE` on the registry functions and on `operator_*` functions only. The registry functions themselves are owned by the NOLOGIN role `pm_registry`, which is the only role with write policies on `tenants`. A fitness test lists its grants and fails on any table privilege (`rolbypassrls = false` is asserted for it too) |
| Data shown | The operator console shows registry data and the provisioning state only: id, slug, name, status, host class, profile, region, setup state and timestamps. It shows no row counts and no tenant content. Usage figures come from observability metrics labelled by tenant, not from tenant tables |
| Audit | Every operator action goes to the platform audit log, shipped to storage outside operator control (T-27 control 4, T-28), and to the tenant's own audit trail when it touches that tenant |

In a client production deployment the operator plane can be disabled in configuration (`OPERATOR_PLANE=disabled`). Provisioning then runs as a command-line job under the same service code and the same `pm_operator` role, with the role's password supplied from that deployment's secret store.

### 4.2 Operator permissions

Operator permissions are **not** tenant permissions. They carry a new scope mark **(O)**, never appear in a tenant role template and are not in any party ceiling. Section 13 lists the strings to request.

### 4.3 Break-glass (T-27)

Support access to a tenant is an **`operator_access_grant`** (assumed, class TEN so the tenant sees it). There is no standing access. The flow:

```mermaid
stateDiagram-v2
    [*] --> Requested: operator files request (ticket, reason, scope, duration)
    Requested --> Consented: tenant admin approves (step-up)
    Requested --> Denied: tenant admin denies, or request expires in 24 hours
    Consented --> Active: second operator approves (four eyes)
    Active --> Ended: expires, or operator ends it, or tenant admin revokes
    Requested --> EmergencyActive: P1 only: two operators and a security officer, tenant notified at once
    EmergencyActive --> Ended: expires
    Ended --> [*]
    Denied --> [*]
```

| Scope | What the operator can do | Default duration |
| --- | --- | --- |
| `diagnose_metadata` | See logs, traces and metrics for the tenant. No tenant rows | 60 minutes |
| `view_as_readonly` | The tenant UI as a fixed role `support_readonly`: `*:view` only. S2 to S4 fields are masked. **Classes CON and PRV are excluded entirely**, as S3 and S4 already are: no row of them is returned and no total that includes them. No download, export, print or signature | 30 minutes, maximum 60 |

- **A host's consent can never open another party's commercial data.** The tenant admin consents on behalf of the host organisation only, and L-039 puts subcontract money and party-private data (classes CON and PRV) beyond the host's authority. There is therefore no scope that unmasks them. This is enforced in the policy service for the `support_readonly` principal and tested (TO-T34).
- **Writes by support are not part of this path.** A repair is a reviewed script or migration run by the deployer under change control.
- **Both identities on every event.** An operator action inside a grant writes the audit event with the operator identity as actor and the tenant user (if any) as the context. The tenant sees a live banner ("Support access active, ends at HH:MM") and an entry in **Operator access** (permission `operator_access:view`).
- **Time limits are enforced twice:** by the TTL of the support session in the store and by `expires_at` in the grant row, which the policy service checks on every request.
- **Emergency path.** Only for a declared severity-1 incident, with two operators and a security officer, and the tenant is notified immediately by e-mail and in-app. A tenant with `no_emergency_override` (the government setting) cannot be entered this way.
- **Reconciliation (`ST-21`).** A daily job compares every grant, every infrastructure break-glass session and every support session with an approved ticket and the platform audit log, and fails loudly on a mismatch. It runs per tenant under that tenant's scope and writes its result outside the tenant database.
- **Infrastructure break-glass** (shell, database administrator, key administrator) follows the same four rules (ticket, consent, time box, recorded session) and is specified by the ADR-0012 support-access follow-up. This design needs that follow-up to name the person who approves in case B (5.2).

## 5. What the host's operators could technically see

The owner's question g is open: who runs the servers for a host. The honest answer is that **no application-level design stops an operator who controls the running application and its keys**. The table states what each role can technically read, so the owner can decide knowing it. Sensitivity classes are from spec 01 section 3.5. "Subcontract money" is the S2 commercial data of L-039: subcontract prices, rates, sums, certified amounts and anything that exposes the main contractor's margin.

### 5.1 What each role can read

| Role | Case A (we operate) | Case B (the host operates) |
| --- | --- | --- |
| Tenant admin of the host, in the app | Only what its role allows. Not guest party-private (PRV) data. Not subcontract money (class CON) | Same |
| Project users of other parties | Their own scope under the policy service | Same |
| Platform operator on the operator plane | Registry and provisioning state only | Same, run by the host's deployment operators |
| Support under break-glass (4.3) | Masked tenant UI, time-boxed, consented, audited | Same, plus the host's IT must open the path |
| Database administrator | **All plaintext rows**: S0, S1 and S2 (including subcontract money). S3 and S4 fields are ciphertext | **All plaintext rows**, run by the host's staff |
| Object-storage administrator | Files, which are encrypted by the provider's server-side key and readable to anyone holding the storage role | Same, host's staff |
| Key administrator (KMS) | Can unwrap data keys, so S3 and S4 | Host's staff in case B. A client-held HSM or Vault (ADR-0012 key-custody port) keeps it with the host |
| Deployer (can ship code) | Can ship a build that reads anything the app can read | Host's staff |
| Backup holder | A restore shows everything above | Host's staff |

### 5.2 The L-039 consequence

Subcontract money lives in the host tenant's database, in plaintext columns, because only S3 and S4 are field-encrypted today. So:

- **Case A:** our staff could read it. The controls are organisational and detective: no standing access, separation of duties between database, key and deploy roles, recorded and consented break-glass, an audit log outside our control (T-27) and contract terms.
- **Case B, host is the owner:** the owner's IT staff could read the main contractor's subcontract margins, which the owner's *role* in the app is not allowed to see.
- **Case B, host is a consultant:** the consultant's IT staff could read what L-039 says the consultant must not know. This is the sharpest conflict with the owner's rule.

### 5.3 Options, with what each costs

| Option | Effect | Cost |
| --- | --- | --- |
| 1. Contract and audit rights only | Deters, does not prevent | None in code. Weak on its own |
| 2. We operate every host's deployment (case A only) | The host's IT never touches the database. Trust moves to our controls in section 4 | We carry the operational duty. A government client may not accept it |
| 3. Application-level encryption of S2 money fields in classes CON and PRV, with one data key per tenant wrapped by the KMS | A database administrator who has no KMS role sees ciphertext | A deployer or key administrator still wins. Adds key handling to every money read and blocks database-side sums |
| 4. As 3, with **a data key per organisation wrapped by a key that the organisation controls** (the key-management port, ADR-0012) | The host cannot decrypt a guest's money fields without that guest's key grant. The guest sees the unwrap requests in its own key audit and can revoke | Heavy: availability depends on the guest's key service, aggregates exist only inside a live session, and a malicious host app can still ask the guest's key service while a guest session is open. Detective and revocable, not preventive |
| 5. Client-side encryption | Would stop a malicious host | Breaks reports, search, approvals and server-side aggregates. Not compatible with the product |

**Recommendation (for the leader and, in plain words, for the owner):** for the R1 pilot choose option 2 plus option 3 behind a flag (designed in, not built in R1), and write the residual risk into the host contract. Do not let a **consultant host operate its own servers** until option 4 has an ADR, because it is the case where the rule of L-039 is most exposed. The leader decides whether option 3 and 4 need an ADR now. This design does not depend on the choice: every table and function below works under all of them.

## 6. The invitation lifecycle

### 6.1 Model

The merged `user_invitations` table (migration 0001, class TEN) is **extended** to serve three purposes (and one reserved kind, `tender_guest`, designed in PR #92), and no second invitation table is added. Every invitation is bound to **one tenant and one user row**. The columns below marked "new" come in a named migration (12.4).

| Purpose | Created by | Effect on acceptance | Default lifetime |
| --- | --- | --- | --- |
| `first_admin` | Operator provisioning | Links the identity to the first admin's user row. Sets `first_admin_accepted_at` and `setup_state = ready` | 14 days, hard cap 30 |
| `org_admin` | Project admin, `participant:invite` | Links the identity to the invited organisation's admin user row and moves the participant from `invited` to `active` | 14 days, hard cap 30 |
| `member` | Admin or organisation admin, `user:invite` | Links the identity to a member user row | 14 days, hard cap 30 |
| `tender_guest` (**reserved, not built here**) | The tender runner (PR #92, `docs/design/tender.md`) | Links the identity to a bidder organisation's contact user. The organisation has `access_mode = tender_guest` until award. A bidder is a guest, not a participant | Set by the tender design |

The lifetime is the spec 01 product default, configurable in `invitation_policy`. A hard cap bounds resends.

| Column (assumed) | Notes |
| --- | --- |
| `id`, `tenant_id`, `user_id`, `purpose`, `organisation_id`, `participant_id` (null unless `org_admin`) | `(tenant_id, user_id)` and `(tenant_id, organisation_id)` are composite foreign keys (Amendment 2) |
| `status` | `pending`, `accepted`, `revoked`, `expired`. `expired` is also computed from `expires_at`, so a late sweeper never extends a token |
| `token_hash` (merged) | The SHA-256 of the secret, unique, as merged. A resend writes a new hash, so the old token dies |
| `purpose`, `status`, `organisation_id`, `participant_id` (new) | As in the purpose table above |
| `invitation_deliveries` (new, separate short-lived table) | One row per send: `invitation_id`, the raw token encrypted under the key port (ADR-0011's wrapped data key, AES-256-GCM with the row id as additional data), `expires_at` (at most 1 hour), `attempt`. The mail worker decrypts it, sends the e-mail and **deletes the row**. An undelivered row is removed when it expires. A resend creates a new row |
| `oob_code_hash`, `oob_attempts` | First-admin and, optionally, org-admin invitations (6.4). Hash with a per-row salt |
| `recipient_email_enc`, `recipient_email_hmac` (new) | The address is encrypted with the tenant data key (S1 personal contact data). The HMAC (a keyed hash, never a plain hash) deduplicates pending invitations. Both are erased 30 days after the invitation ends |
| `expires_at`, `max_expires_at`, `created_by`, `created_at` | |
| `resend_count`, `last_sent_at`, `delivery_state` | `queued`, `sent`, `delayed`, `bounced`. `delayed` is shown for any throttling reason, without saying which |
| `failed_attempts`, `locked_at` | Five failed accepts lock the invitation until a resend |
| `accepted_at`, `accepted_identity_id`, `revoked_at`, `revoked_by` | `accepted_identity_id` is kept for audit and replay analysis |

### 6.2 The token

- **Format (as merged):** `<tenantId>.<secret>`, where the secret is 32 random bytes in base64url and only its SHA-256 is stored (`InvitationTokens`, `apps/api/src/modules/tenancy/services/invitation-tokens.ts`). The tenant id is **not authority**: it only tells the server which tenant scope to open before it looks anything up.
- **Delivery without a raw token in events.** The outbox carries thin events (ADR-0013 D6), so `invitation.issued.v1` holds only the invitation id and attempt. The raw token goes to the mail worker through the short-lived, encrypted `invitation_deliveries` row (6.1), which the worker reads by invitation id, decrypts through the key port, uses and deletes. **No raw token ever appears in an outbox payload, an event, a log line or an audit event** (TO-T23).
- **Rejected:** deriving the token by HMAC from a stored nonce (my first draft). The merged scheme is simpler, and the delivery row bounds how long any recoverable token exists to about an hour.
- **Lookup without a cross-tenant read.** The server parses the tenant id, calls `withTenant` for it and then looks the hash up under that tenant's row-level security. A token with a wrong tenant id finds nothing. A forged token for a victim tenant finds nothing, because it cannot know the secret. There is no `invitation → tenant` index, so no global table is added.
- **Constant time.** The path performs the same work (parse, tenant scope, indexed lookup, hash comparison with `timingSafeEqual`) for a malformed, unknown, expired, used and revoked token, and returns the same answer (6.6).

### 6.3 States

```mermaid
stateDiagram-v2
    [*] --> Pending: create (admin or operator)
    Pending --> Pending: resend (new token, old token dead)
    Pending --> Accepted: accept (holder, step-up, code if required)
    Pending --> Revoked: revoke (invitation:revoke)
    Pending --> Expired: expires_at passes
    Pending --> Pending: failed attempts under 5
    Pending --> Locked: fifth failed attempt
    Locked --> Pending: resend
    Accepted --> [*]
    Revoked --> [*]
    Expired --> [*]
```

`Locked` is a `locked_at` value on a `pending` row, shown as its own state in the UI.

### 6.4 Accept (the only way to link a login)

Acceptance needs five things together: **possession of the token**, **an authenticated session**, **a fresh MFA**, **the out-of-band code** where the invitation requires one, and, for platform-realm identities, **the verified e-mail matching the invited one**.

**How the token travels.**

1. The e-mail link is `https://<web-origin>/invite#<token>`. The token is in the **URL fragment**, which browsers do not send to servers and do not put in a `Referer`. The page sets `Referrer-Policy: no-referrer`.
2. The SPA reads the fragment, removes it with `history.replaceState` and calls `POST /api/invitations/preview` with the token in the **body**. The answer is the same shape for every invalid case (6.6). A valid token returns what the person needs to decide: the host's name, the inviting organisation's name, the purpose and, when relevant, the project name and party type, the masked invited address (`a***@e***.com`) and whether a code is needed.
3. If there is no session, the SPA starts login with `POST /api/auth/login/start` carrying `invitation: { token }`. The BFF keeps the token in the **server-side pending-login record** (and then in the session record as `pendingInvitation`, encrypted, 15-minute TTL). The token is never in a query string and never in browser storage across the redirect. **This extends ADR-0011 D1 and D2 and needs the leader's confirmation** (question L-2). The fallback is an in-memory token and a second click on the e-mail link after login.
4. After login the BFF redirects to `/invite/accept` (no token in the URL). The page asks for the code if needed and calls `POST /api/invitations/accept`.

**Server steps, one transaction under `withTenant(tenantId)`.**

1. Re-read `pendingInvitation`, parse the tenant, open the tenant scope, load the invitation `FOR UPDATE`.
2. Check: hash match, `status = pending`, `expires_at > now`, `locked_at` null, the tenant of the row equals the scope (it must, under row-level security), and the target user row has `identity_id IS NULL`. Any failure increments the counter and returns the uniform `422 INVITATION_INVALID`.
3. **Step-up.** The policy metadata is `stepUp: { minAcr: 'pm-mfa', maxAuthAgeSeconds: 300 }` (ADR-0011 D5). Authentication strength is read only from tokens of the platform realm, never from a claim asserted by a customer's identity provider (T-43). A stale session returns `401 STEP_UP_REQUIRED` and the SPA runs the step-up flow, which keeps the same session and the pending invitation.
4. **Out-of-band code**, when `oob_code_hash` is set: compare in constant time. Five wrong codes lock the invitation (`failed_attempts`). The code is not valid for any other invitation.
5. **E-mail binding.** For a platform-realm identity with `email_verified = true`, the normalised e-mail must equal the invited one (`invitation_policy.email_binding`, default `enforce`). A mismatch is a failed attempt with the uniform answer. This is a **gate on a token holder**, not a way to find or merge identities: no step searches for an identity by e-mail, and nothing links by e-mail (ADR-0011 D7). Federated customer identity providers are out of R1 (6.7).
6. **Link.** Set `users.identity_id` to the session's `identityId` (derived from the verified `iss` and `sub`, never from the request), call `register_identity_tenant(identityId)` (merged in migration 0001, reads `app.tenant_id` and checks that a live user of the tenant holds the identity), set the user to `active`, mark the invitation `accepted` with `accepted_at` and `accepted_identity_id`, clear the encrypted e-mail, and activate the participant when `purpose = org_admin`. A unique `(tenant_id, identity_id)` makes a second link of the same identity to the same tenant fail with `422 IDENTITY_ALREADY_LINKED`. The identity's holder learns only that they already have a row there.
7. Write the audit events (`invitation.accepted`, `identity.linked`) and the outbox events, in the same transaction.
8. After commit: rotate the session id (ADR-0011 D7), set `activeTenantId` and `userId`, return the next route (project picker, or the project when one participant is the only choice).

**Replay.** A second use of the token finds `status = accepted` and gets the uniform answer. It also writes `invitation.replay_attempt` and raises the `invitation_replay_total` metric. Two simultaneous accepts serialise on `FOR UPDATE`, and exactly one wins.

**Why the second channel for `first_admin`.** A mis-sent first-admin e-mail is a tenant takeover. The operator receives an eight-character code (Crockford base32, single use) once, on the provisioning screen, and tells the customer by a different channel (a call to the contact on the order form). An attacker would need the mailbox **and** that channel. `org_admin` invitations can enable the same code (`invitation_policy.oob_for_org_admin`, default off, on for government tenants).

### 6.5 Resend, revoke, expire

- **Resend** (`user:invite`): a new token hash and delivery row, `resend_count + 1`, a new `expires_at` of now plus the lifetime but never beyond `max_expires_at`. Limits: three resends per invitation per 24 hours, 60 seconds between resends. The old link stops working at once, which also answers "I sent it to the wrong address": revoke, then create a new invitation for the right one.
- **Change of address** is not allowed on an existing invitation. Revoke and create a new one. The e-mail-binding rule makes this the only safe option.
- **Revoke** (`invitation:revoke`): `status = revoked`. It cannot revoke an accepted invitation. Removing an accepted person is `user:suspend`. Revoking the last open `first_admin` invitation of a tenant that has no active admin shows the operator a "no tenant admin" flag.
- **Expiry:** enforced by `expires_at` in every query. A per-tenant sweeper marks rows `expired` and erases the encrypted address 30 days after the end. The sweeper runs under that tenant's scope (T-16).
- **Last admin.** The last active tenant admin cannot be suspended, removed or lose the role: `422 LAST_TENANT_ADMIN`. The console nudges the host to have at least two admins within 14 days.

### 6.6 Abuse limits and uniform answers

| Control | Default (configurable) |
| --- | --- |
| Create single invitations | 30 per inviter per hour, 200 per tenant per hour. Batch rows do **not** count here (6.8 has its own allowance) |
| Create batch invitations | Up to 200 rows per batch, 3 batches per inviter per hour, 1,000 invitations per tenant per day (6.8). Only holders of `user:invite_batch` |
| Pending invitations per tenant and e-mail (by HMAC) | 3 |
| Resend | 3 per invitation per 24 hours, 60 seconds apart |
| Preview and accept attempts | 10 per minute per IP, 20 per hour per tenant scope, 5 failures per invitation then locked |
| E-mail sends to one recipient across the platform | 5 per 24 hours. The limiter is a Valkey counter keyed by an HMAC of the address. It stores no tenant data. Over the limit, the send is **silently delayed** and the inviter sees `delayed`. A visible refusal would tell the inviter that other tenants wrote to that person |
| Failed attempts and replays | Audited. An alert fires above a threshold per tenant |

**Demo deployments send invitation e-mail to the mail sandbox only** (ADR-0012). The mail worker reads the validated `DEPLOYMENT_PROFILE`: in `demo` the transport is bound to the sandbox host at start-up and no recipient address can override it. Production and local profiles never use the sandbox transport. The worker refuses to start if the transport and the profile disagree.

**An address that already belongs to a user of this tenant (single and batch routes).** Creating an invitation for an address that matches (by the keyed hash) an existing user row of the same tenant, in any organisation, is refused with **`422 INVITATION_EMAIL_IN_USE`**. The route that creates invitations for a tenant's users (`user:invite_batch` for batches, `user:invite` for single invitations by a tenant admin) belongs to a caller who can already see the tenant directory, so the answer reveals nothing new. An **organisation admin** who invites with `user:invite` does not see other organisations' users, so for that caller the same code is returned **without** saying which organisation or person holds the address (the body is identical for every cause). The platform still learns nothing across tenants: the check reads only this tenant's rows under row-level security. To put an existing user into another organisation of the tenant, a tenant admin adds a membership (not an invitation). Open question L-11 asks whether the organisation-admin case should be accepted.

**One answer for every invalid token.** Unknown, malformed, expired, used, revoked, locked, wrong tenant, wrong e-mail and wrong code all return the merged uniform `422 INVITATION_INVALID` with the same body and similar timing. The text tells the person to ask the sender for a new invitation. Creating an invitation for an address that already exists in the identity provider looks identical to creating one for a new address (T-12 control 1): the platform has no directory of addresses to search, and it never calls the identity provider to check.

### 6.7 Threats and defences

| Threat | Defence |
| --- | --- |
| Token theft from the mailbox | Fragment delivery, e-mail binding, MFA step-up, and for the first admin the out-of-band code. The token is single use and short-lived |
| Token theft from the browser (script) | The token is held server-side across the login redirect. The SPA keeps it in memory for one call. CSP without `unsafe-inline` (T-10) |
| Replay of an accepted token | Uniform refusal, audit, metric |
| Guessing or enumeration | 256-bit secret, uniform answers, rate limits, locking, no e-mail directory |
| Invitation to the wrong person | The accept page shows host, inviter and role. E-mail binding. A "this is not for me" action revokes the invitation and notifies the inviter |
| A tenant admin poisoning someone's sign-in list | `createUser` and every admin route refuse an identity id (`400`). Only acceptance calls `register_identity_tenant`, and only with the session's own identity (Amendment 1, ADR-0011 D7). A test proves it (section 15) |
| A participant inviting into another party | `user:invite` is scoped to the inviter's own organisation (A2). The permission set offered is the party ceiling intersected with the inviter's own permissions (T-03) |
| A tenant-controlled identity provider asserting e-mail or MFA claims | R1 accepts invitations only for platform-realm accounts. Federation needs its own review: binding is then by `iss` and `sub`, e-mail binding is off, and the platform challenges MFA itself (T-11, T-43) |
| Cross-tenant token use | The tenant in the token sets the scope, the row must exist under it, and the bound user row belongs to that tenant. A token cannot be used in another tenant's scope |
| Registry or invitation confusion across tenants | There is no cross-tenant index. Tests assert it (section 15) |

**How a new person gets an account** (platform realm) needs a realm change: self-registration reachable only from a login transaction that carries a pending invitation, with an answer that does not reveal whether an account exists. Whether Keycloak 26.8.2 supports this with a standard flow or needs a small custom authenticator is **UNVERIFIED** (question L-3). The dev realm has `registrationAllowed: false`.

### 6.8 Batch invitations

A host or an organisation admin often has to bring on 50 to 200 people at once. The batch route uses the **same invitation engine** as the single route (6.1 to 6.7). It adds no second path for tokens, links or acceptance.

**Request.** `POST /api/users/batch-invitations` (permission **`user:invite_batch`**, held by tenant admins only), with one `Idempotency-Key`. Each row may name roles under **exactly the rule of the single route** (6.7, 7.3): the roles a row may carry are the party ceiling intersected with the inviter's own permissions, and the batch asks for no permission beyond that.

- as a JSON array of rows: `{ email, displayName, organisationId, roleKeys[], jobTitle?, locale? }`; or
- as a CSV upload (`multipart/form-data`, UTF-8, one header row with those column names, at most 200 data rows and 256 KB).

The invitation purpose is `member`. A batch of new organisations is not part of this route (7.3 invites organisations one by one).

**Status codes.** A failure of the **shape** of the request is `400 VALIDATION_FAILED` with the standard `errors[]` paths (`rows.17.email`): a bad schema, bad address syntax, **more than 200 rows**, a file that is too large or not UTF-8, a missing CSV header, and a cell that starts with `=`, `+`, `-`, `@`, tab or carriage return (refused, because the value is exported later, T-41). A **per-row business refusal** keeps its own code in that row's entry of the `rows` extension member (for example `FORBIDDEN`, `REFERENCE_INVALID` or `INVITATION_EMAIL_IN_USE`), and is never rewritten as a validation failure.

**Validate every row, check the allowance, then commit all or nothing.**

1. **Parse and shape pass, no writes.** Parse the JSON or CSV and apply the shape rules above, **including the cap of 200 rows per batch**. Any shape failure is `400 VALIDATION_FAILED`, which wins over everything below, because the rows cannot be trusted until they parse. Then canonicalise the rows (addresses normalised, role keys sorted, fixed field order, row order kept) and compute the idempotency fingerprint from them.
2. **Replay lookup, before any state check** (R6: authenticate, authorise, replay, then state checks). Look the `Idempotency-Key` up in the platform store. If a **stored 2xx response with the same fingerprint** exists, **replay it at once and run nothing below**. Without this step a retry after a timeout would see its own addresses as already in use, or its own allowance as consumed, and would return an error instead of the stored `201`. The same key with a different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`, and a concurrent request with the same key is `409 IDEMPOTENCY_IN_PROGRESS`.
3. **Per-row business pass, no writes, for every row.** The inviter's authority over the organisation (A2) and over each role, `REFERENCE_INVALID` for an organisation of another tenant or one that is not visible, a duplicate address inside the batch, and an address already used in this tenant (`INVITATION_EMAIL_IN_USE`, the one rule in 6.6). Every row is checked, so one response lists every problem.
4. **Allowance check, after the per-row pass.** Batches have **their own allowance**, separate from the single-invitation limits of 6.6, which stay at 30 per inviter per hour and are not used by batch rows. The values are configuration. The **200-row cap is a shape rule (step 1, `400`)**. The two **allowances** are **3 batches per inviter per hour and 1,000 invitations per tenant per day**. A batch over either is refused whole with **`422 INVITATION_BATCH_LIMIT_EXCEEDED`**. Its problem body carries **both** `params` (`limit`, `window`, `used`, `requested` and which allowance tripped) **and** `rows` (the result of every row from step 3), so a caller learns the allowance and the row problems in one response. This is a `422`, not a `429`: it is a business limit, and the caller may retry after the window.
5. **Outcome.** If step 4 tripped, the answer is `INVITATION_BATCH_LIMIT_EXCEEDED` (with `rows`). Otherwise, if any row was refused in step 3, the answer is **`422 INVITATION_BATCH_REJECTED`** with `rows`. Otherwise the batch commits. Nothing is written for a refused batch, and a refused batch counts nothing against any allowance.
6. **Commit, one transaction** under `withTenant`: first take the allowance. The counter rows (a tenant-scoped `invitation_batch_allowance` row per scope and window) are created with **`INSERT ... ON CONFLICT DO NOTHING`**, and then **both scopes, inviter and hour and tenant and day, are updated in this one transaction** with a guarded update (`count = count + n WHERE count + n <= limit`) that must change exactly one row per scope. Then create every unlinked user row, membership, role assignment and invitation (with its delivery row), the audit events and the outbox events. Because the counters move in the commit transaction, **a refused or rolled-back batch counts nothing**, and two concurrent batches cannot both pass a limit. A failure at commit (a counter, or a unique-constraint race) rolls back the whole batch and returns the matching answer above. Nothing is ever half created.

**Response.** `201` with `batchId` and one result per row, in input order: `{ row, status: 'queued', userId, invitationId }`. It carries no token and no address.

**Idempotency.** The `Idempotency-Key` fingerprint covers **the parsed, canonicalised rows** (addresses normalised, role keys sorted, fields in a fixed order, row order kept), not the raw bytes. The same rows sent as JSON or as CSV therefore give the same fingerprint. A replay with the same fingerprint returns the stored `201` **at step 2, before any state check**. The same key with different rows is `422 IDEMPOTENCY_KEY_REUSED`. Only 2xx responses are stored (3.3), so a refused batch can be corrected and resubmitted with the same key.

**Audit.** One `invitation.created` audit event **per row**, each carrying the `batchId` (identifiers and hashes only, R-37), and one **`invitation.batch_submitted`** event carrying the `batchId` and the row count and nothing else. A single row can be revoked later with the ordinary revoke action.

**E-mail goes through the planner.** Each row emits `invitation.issued.v1`. The notifications module (ADR-0015, PR #59) consumes it and **its planner decides when and how each e-mail is sent**, including spreading a batch over time and the per-recipient limits of 6.6. The tenancy module **never calls a mail transport directly**, for a batch or a single invitation, and in demo deployments the planner's transport is the sandbox (6.6). A row's delivery state is shown afterwards in the user list (`queued`, `sent`, `delayed`, `bounced`).

**Tests (section 15.2):** TO-T39 to TO-T48.

## 7. Organisations, parties and projects

### 7.1 Organisation directory

The host admin (or a project admin for organisations they are inviting) creates organisation rows in the host tenant (class TEN, ADR-0005 Amendment 1).

- **Fields:** legal name EN and AR, trade licence number and expiry, emirate, TRN, `kind` (`company` or `jv`, assumed), `access_mode` (`user` or `record_only`), parent organisation, `tenant_owned`.
- **Duplicates:** `(emirate, trade_licence_no)` is unique inside the tenant. A duplicate returns `422 ORGANISATION_DUPLICATE` with the id of the existing row, which the caller may see because it is in the same tenant. **Nothing compares licence numbers across tenants** (Amendment 1).
- **Licence expiry** feeds the alert job (spec 01 6.10).
- **Stamp and signatories.** An organisation admin uploads the company stamp (through the attachments pipeline, ADR-0007) and names its authorised signatories. The data model and the verification rules belong to the digital signatures session. This design reserves the permissions (section 13) and the two onboarding checklist items, and nothing else.
- **A person's company is repeated per host.** A subcontractor working for three hosts has three organisation rows. The invited organisation's admin confirms and corrects the details the host typed. This cost is accepted in Amendment 1 and is the revisit trigger there.

### 7.2 Creating a project

`POST /api/projects` (permission `project:create`, tenant scope):

1. Check the tenant is `active` and its `host_class` is valid (3.5). A tenant that is `read_only` or worse returns `422 TENANT_READ_ONLY` or `422 TENANT_SUSPENDED`.
2. Validate: name EN and AR, code (unique per tenant after normalising, `422 PROJECT_CODE_TAKEN`), emirate profile (in `enabled_jurisdictions`), dates, currency (default AED), calendar and the role-template set, and the creator's `hostPartyType` (must be a host party type of the tenant's class and the creator's organisation must be the tenant-owned one).
3. In one transaction: insert the project in `Setup`; call `register_project_host(projectId)` (Amendment 1, reads `app.tenant_id`, raises if null); insert the **host participant** (`is_host = true`, `active`); insert the creator's `project_member` with the project admin role; write the audit event and the outbox event.
4. The project moves `Setup` to `Active` (spec 01 5.5) when the project admin activates it. Activation requires roles installed and calendars set. It does not require any guest to have accepted.

### 7.3 Participants and invitations

The project's party catalogue is **PARTIES.md in PR #62**. (Tender bidders are guests but not participants, and are designed in PR #92, `docs/design/tender.md`.) The type lives on `participant`, per project, and one organisation can hold several participant rows on a project (for example lead consultant and supervision consultant). Unique `(project_id, organisation_id, party_type)` (R-22 as amended).

`POST /api/projects/:projectId/participants` (permission `participant:invite`, `Idempotency-Key`):

| Field | Rule |
| --- | --- |
| `partyType` | A type from the catalogue whose **release is at or before the running release**, else `422 PARTY_TYPE_NOT_AVAILABLE`. Not `fm_operator` (L-042). Not a host type with `is_host` (a project has one host) |
| `appointedByParticipantId` | Defaults to the inviter's participant. The catalogue's "appointed by" rule must allow it, else `422 PARTY_TYPE_NOT_ALLOWED`. The **host admin may invite any type on behalf of the correct appointer**. Another participant may invite only types it may appoint (for example a main contractor appoints a domestic subcontractor, a lead consultant appoints a design sub-consultant). A nominated subcontractor is nominated by the client and contracted by the main contractor (Amendment 4) |
| `organisationId` or `organisation{...}` | An existing organisation of this tenant, or the details of a new one |
| `admin{email, displayName}` | Required for `access_mode = user`. Creates the user row (unlinked) and a `org_admin` invitation |
| `accessMode` | **Derived from the R1-mode column of PARTIES.md for every type**, never chosen by the caller. At this review that makes `testing_lab`, `tpi_agency`, `master_developer`, `insurer_broker`, `bonding_bank` and `authority` record-only (L-040). A change to a type's mode in PARTIES.md changes this with it. A record-only party gets the organisation and the participant row and **no user and no invitation**. The main contractor's users maintain its records |

The inviter must hold every permission it delegates (T-03). **No host approval is needed for a main contractor to invite its own subcontractors, suppliers and agencies** (its supply chain, L-039). The host sees the full participant list, can suspend any participant, and every invitation is audited with both identities. The invited organisation lands with the **party-class ceiling only**, narrowed by its type. If the organisation already has an active admin on the project, a second appointment for it needs no new e-mail: the organisation admin confirms it in the app (`participant:accept`).

**A JV** (ADR-0005 Amendment 3): create an organisation with `kind = jv`, link its members (organisations of this tenant) and invite it as a participant of the appropriate type. JV staff are members of the JV organisation and act with `party_org_id` set to it. The effective-dated shares (`jv_venture`, `JvShare`) belong to spec 05 and are not built here.

**Conflict with Amendment 3.** Amendment 3 says the JV is hosted by the lead partner's tenant. Under L-043 a JV of contractors is a guest on the host's project, and only a JV of consultants or of owner-side parties could host through its lead partner. Amendment 3 needs a wording change (section 17, deviation 5).

**Participant lifecycle** is spec 01 5.5: `invited`, `active`, `suspended`, `removed`. Suspending or removing a participant lists its open steps for reassignment and emits E-07.

### 7.4 One account per project?

L-038 says each project is a different set of accounts. The model realises it without separate logins:

- A person has **one user row per host tenant** and one identity.
- A person is on a project only through a `project_member` row for a participant. Another project of the same host means another `project_member` row. The organisation admin assigns its users to projects (`role:assign` at project scope).
- The project picker lists a person's projects with the **party type and organisation** they hold on each (ADR-0011 D7, PARTIES.md picker).

## 8. Multi-tenant users and guests of several hosts

- **One identity, one user row per host tenant.** Acceptance of a second host's invitation links the new row to the same identity (the holder's `sub`). `identity_tenant` then lists both tenants. Nothing merges across tenants, and no step uses e-mail to find the person (Amendment 1).
- **Discovery.** At login the BFF calls `tenants_for_identity(identityId)` (ids only). For each tenant it opens that tenant's scope and reads the tenant's display name, the user row and the projects with the party type, **under that tenant's row-level security** (ADR-0011 D7). It returns `[{tenantId, name, projects: [{projectId, name, partyType, organisation}]}]`. A guest consultant with three hosts sees three groups. No query ever reads two tenants' rows together.
- **Switcher.** The web header shows the active host and project. Switching calls `POST /api/auth/tenant` (ADR-0011), which re-resolves the user row, applies step-up when a role there requires it and rotates the session id. The client clears its query cache and any per-tenant local state on every switch (T-17). Two browser tabs on two hosts work through `X-PM-Tenant` for tenant-scoped routes and through the project's own host for project routes. A conflict is `400 TENANT_CONTEXT_MISMATCH`.
- **Profile drift.** The identity provider is the source of name, locale and mobile. The BFF updates the **active tenant's** row at login and again on each switch, not every tenant's row at login, to avoid a write fan-out. The tenant row owns job title and status.
- **A tenant's suspension affects only that tenant.** The identity's other tenants keep working. In the picker the suspended tenant appears with a "suspended" badge and no project list.
- **What a host can learn about a guest's other hosts:** nothing.
- **A person with two identities** (two e-mail addresses at two hosts) stays two identities. There is no merge. This is a cost of Amendment 1 and is acceptable.

## 9. Offboarding

### 9.1 Tenant states

```mermaid
stateDiagram-v2
    [*] --> provisioning
    provisioning --> active: provisioning complete
    provisioning --> abandoned: operator abandons
    active --> read_only: non-payment grace, or offboarding notice
    active --> suspended: operator suspends
    read_only --> active: reinstated
    suspended --> active: reinstated
    suspended --> read_only: partial reinstate
    read_only --> offboarding: host requests exit
    suspended --> offboarding: contract ends
    offboarding --> retained: export window closes
    retained --> deleted: retention ends and approvals complete
    abandoned --> [*]
    deleted --> [*]
```

| State | Tenant users | Operator | Background work |
| --- | --- | --- | --- |
| `active` | Normal | Registry only | Normal |
| `read_only` | Reads and exports. Writes refused with `422 TENANT_READ_ONLY` | Same | Notifications continue. Scheduled jobs that write are paused |
| `suspended` | Refused with `422 TENANT_SUSPENDED` | Same | Queued jobs for the tenant are skipped and the outbox relay holds its events. API keys and webhooks stop |
| `offboarding` | Read-only plus the export screens | Same | As `read_only` |
| `retained` | Refused. Access only by legal request through break-glass | Same | Stopped. Only retention jobs run |
| `deleted` | None | None | None |

Who changes state: `operator_tenant:suspend` for `read_only` and `suspended` and back. A host admin with `tenant:offboard` can **request** offboarding (step-up, audited). The operator completes it. `deleted` needs two operators and a recorded retention check.

### 9.2 Effects on sessions and the identity index

- **Suspension is checked on every request** by the tenant resolver: it reads `tenant_status()` (assumed registry function, no argument, reads `app.tenant_id`) with a 30-second per-instance cache. On a state change the operator publishes an invalidation, so enforcement is immediate on the instance that handled it and within 30 seconds on the others (R-21 bound). Open streams for the tenant are closed (ADR-0011 D13).
- **Sessions are not destroyed.** A session belongs to an identity, and the identity may have other tenants. The next request in the suspended tenant gets `TENANT_SUSPENDED`. The user can switch to another tenant.
- **Deletion** removes the tenant from every identity's list. `purge_tenant_global_rows()` (assumed, operator-only, reads `app.tenant_id`) deletes the tenant's `identity_tenant` and project-index rows in the same transaction as the final steps. Users in other tenants are unaffected.
- **A user removed in one tenant** leaves that tenant's list in the same transaction (ADR-0011 D12) and keeps the others.

### 9.3 Export (TO-D7)

- **Requested** by `tenant:export` (step-up). It runs as a background job that **uses the policy service as the requesting principal**, one export per organisation:
  - the host organisation's export contains what the host can see, and never a guest's party-private rows or contract-scoped rows the host is not a party to (L-039);
  - each guest organisation exports **its own party data** through `organisation:export`, so a guest does not depend on the host's goodwill;
  - the format is open: JSON Lines and CSV for records, the original files from the attachments pipeline, and a manifest with SHA-256 for every file. The bundle is encrypted. The one-time key is shown to the requester and is never sent by e-mail.
- **Download** is by a short-lived presigned URL (ADR-0007), audited, with a download-count limit.
- **Guests are told** 30 days before a host's tenant moves to `retained` or `deleted`, with a link to their own export. The notice period is a product default (configurable).
- Export is not a database dump. Tests assert that no row outside the principal's visibility is present (section 15).

### 9.4 Delete or retain (ADR-0019 in parallel)

This design states what offboarding needs from ADR-0019 and does not decide it:

- **Retention clock.** Project records are kept 10 years after project close until legal advice confirms (spec 01 13, owner question 3). The audit log is kept for the tenant's life plus 10 years and holds identifiers and hashes only (R-37, D-14). A tenant cannot be `deleted` before `retention_until` unless a documented legal basis and two operators approve.
- **Crypto-shredding.** `deleted` destroys the tenant's data keys (D-07), purges rows and objects and writes a **tombstone** (tenant id and time only, outside the tenant database) that every restore re-applies, so a backup restore cannot bring the tenant back (T-44).
- **Legal hold** blocks deletion (spec 01 R-16).
- **PDPL erasure** of a person inside a live tenant pseudonymises business tables and never edits the audit chain (R-37). Counsel must confirm (D-14).
- **Questions for ADR-0019:** who holds the archive in `retained` (the host's chosen storage or ours), how long guests may keep their own exports, and whether a guest can demand deletion of its party-private data while the host's retention continues (section 18, question L-6).

## 10. Screens (web, English and Arabic)

All screens use the existing shell, are keyboard accessible (WCAG 2.2 AA), mirror for right-to-left, and take every string from the `onboarding` and `admin` namespaces. R-32 makes a missing Arabic string fail CI for these screens. Dates show in the tenant's timezone and calendar settings. Error messages come from the problem `code`, not from server text.

### 10.1 Host admin console (tenant plane)

| Route | Screen | Permission | Notes |
| --- | --- | --- | --- |
| `/admin` | Setup checklist | `tenant:view` | Items: profile complete, organisation licence and TRN, at least two tenant admins, MFA on for admins, stamp and signatories, first project, retention confirmed, operator-access policy reviewed. Each item links to its screen |
| `/admin/organisation` | Our company: profile, licence, stamp, signatories | `organisation:edit`, `organisation_stamp:manage`, `organisation_signatory:manage` | Stamp upload uses the attachments widget. Signatory detail from the signatures session |
| `/admin/organisations` | Organisation directory: list, create, edit, licence badges, JV editor | `organisation:view`, `organisation:create` | The duplicate error shows the existing row inline |
| `/admin/users` | Users and invitations: status, delivery state, invite, resend, revoke | `user:view`, `user:invite`, `invitation:view`, `invitation:revoke` | Shows `delayed` without a reason. Never shows a token. The one-time code for `org_admin` (when enabled) is shown once |
| `/admin/roles` | Role assignment | `role:view`, `role:assign` | Existing screen from spec 01 |
| `/admin/projects` | Projects: list and the create wizard | `project:view`, `project:create` | Wizard: basics, emirate profile and calendar, role-template set, my appointment (host party type), review |
| `/projects/:id/participants` | Parties on this project: tier-grouped catalogue, invite organisation, status | `participant:view`, `participant:invite` | Types that are later releases are visible but disabled with the release shown. Record-only types show "maintained by the main contractor" |
| `/admin/security` | Policy: invitation lifetime, e-mail binding, MFA level per purpose, operator-access policy | `tenant:admin` | Raising strictness is immediate. Lowering needs step-up |
| `/admin/operator-access` | Support access requests, active grants, history, revoke | `operator_access:consent`, `operator_access:view` | A live banner appears in every screen during an active grant |
| `/admin/exit` | Export, retention summary, request offboarding | `tenant:export`, `tenant:offboard` | Per-organisation export status. Guest notice preview |

### 10.2 Invitee and identity-level screens

| Route | Screen | Notes |
| --- | --- | --- |
| `/invite` | Landing from the e-mail link | Reads and removes the fragment. Shows the preview. Single call to action: sign in or create an account |
| `/invite/accept` | Confirm and accept | Shows host, inviter organisation, role and project. Code field when needed. "This is not for me" action. Step-up prompt when required |
| `/picker` | Project picker and tenant switcher (ADR-0011) | Groups by host. Badge for party type and organisation. Suspended tenants marked |
| `/org/onboarding` | First run for an organisation admin | Confirm the company details the host typed, add users, assign roles within the allowed set, upload stamp and signatories |

### 10.3 Operator console (operator plane, separate app shell and origin)

| Route | Screen | Permission |
| --- | --- | --- |
| `/tenants` | Tenant list: slug, name, status, host class, profile, region, setup state | `operator_tenant:view` |
| `/tenants/new` | Provisioning form and result with the one-time code | `operator_tenant:provision` |
| `/tenants/:id` | Status actions: suspend, read-only, reinstate, re-issue first-admin invitation, offboard | `operator_tenant:suspend`, `operator_invitation:reissue`, `operator_tenant:offboard` |
| `/access` | Break-glass requests, approvals, active sessions, reconciliation results | `operator_access:request`, `operator_access:approve`, `operator_access:review` |

The operator console is English only in R1 (internal tool). It still passes the accessibility checks.

## 11. API and problem codes

All routes declare a permission or a documented exemption (R-1, AC-5). Request and response schemas live in `packages/contracts` and the OpenAPI document is generated from them. Every state-changing route is CSRF-protected (ADR-0011 D4), rate-limited and audited. Creating routes accept `Idempotency-Key`.

### 11.1 Operator plane (`/operator/v1`)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /tenants` | `operator_tenant:provision` | 3.1 to 3.3. Step-up. Returns the one-time code once |
| `GET /tenants`, `GET /tenants/:id` | `operator_tenant:view` | Registry fields only |
| `POST /tenants/:id/status` | `operator_tenant:suspend` (or `operator_tenant:offboard`) | Body: target status, reason code. Transitions follow 9.1. `deleted` needs a second approver |
| `POST /tenants/:id/first-admin-invitation` | `operator_invitation:reissue` | Rotates token and code. Step-up |
| `POST /access-requests` | `operator_access:request` | 4.3 |
| `POST /access-requests/:id/approve` | `operator_access:approve` | The second operator. Not the requester |
| `POST /access-requests/:id/end` | `operator_access:request` | |

### 11.2 Tenant plane

The API itself serves `/v1/...`, and **project-owned routes are `/v1/projects/{projectId}/...`**. The paths in this section are written with the `/api` prefix of the BFF in front of it (ADR-0011): `/api/projects/:projectId/participants` is `/v1/projects/{projectId}/participants` on the API. **Every `PATCH`, and `PUT /tenant/profile`, carries the record's version in an `If-Match` header** (an ETag of the form `"<rowVersion>"`). Responses carry `rowVersion` in the body and the same ETag. A missing header is `400 VALIDATION_FAILED` and a stale one is `409 STALE_VERSION` (merged). Bodies never carry `row_version`.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /invitations/preview` | none (token) | Unauthenticated, rate-limited, uniform errors |
| `GET /invitations/pending` | identity-level | The preview of the invitation held in the session |
| `POST /invitations/accept` | identity-level, step-up | Body: optional `oobCode` |
| `POST /invitations/report-misdirected` | identity-level or token | Revokes the invitation, notifies the inviter |
| `GET /users/:userId/invitations`, `GET /invitations` | `invitation:view` | Status and delivery state, never a token |
| `POST /users` | `user:invite` | Creates the unlinked user row and an invitation. **Strict schema: an `identityId` field is `400 VALIDATION_FAILED`** |
| `POST /invitations/:id/resend` | `user:invite` | 6.5 |
| `POST /invitations/:id/revoke` | `invitation:revoke` | 6.5 |
| `POST /organisations`, `PATCH /organisations/:id` | `organisation:create`, `organisation:edit` | 7.1 |
| `POST /projects` | `project:create` | 7.2 |
| `POST /projects/:projectId/participants` | `participant:invite` | 7.3 |
| `POST /projects/:projectId/participants/:id/accept` | `participant:accept` | Organisation admin, additional appointment |
| `PATCH /projects/:projectId/participants/:id` | `participant:edit`, `participant:remove` | Suspend, remove, retype (audited) |
| `GET /auth/tenants`, `POST /auth/tenant` | identity-level | ADR-0011 |
| `PUT /tenant/profile` | `tenant:admin` | Raise-only retention, jurisdictions |
| `PUT /tenant/invitation-policy` | `tenant:admin` | Step-up to lower strictness |
| `GET /operator-access`, `POST /operator-access/:id/consent`, `POST /operator-access/:id/revoke` | `operator_access:view`, `operator_access:consent` | 4.3 |
| `POST /tenant/exports`, `GET /tenant/exports/:id` | `tenant:export`, `organisation:export` | 9.3 |
| `POST /tenant/offboarding-requests` | `tenant:offboard` | 9.1 |

### 11.3 Problem codes

Existing codes are used where they fit (`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `RATE_LIMITED`, `STEP_UP_REQUIRED`, `TENANT_NOT_ALLOWED`, `TENANT_CONTEXT_MISMATCH`). **New codes are added to `PROBLEM_CODES` in `packages/contracts/src/problem.ts` with their status, in the same change, never as inline strings.** There is no `POLICY_DENIED` code.

| Code | Status | When |
| --- | --- | --- |
| `INVITATION_EMAIL_IN_USE` | 422 | The address belongs to a user of this tenant, on the single or the batch route (6.6) |
| `INVITATION_BATCH_REJECTED` | 422 | A batch has per-row business refusals. The `rows` member carries each row's own code (6.8) |
| `INVITATION_BATCH_LIMIT_EXCEEDED` | 422 | A batch is over the inviter's hourly batch count or the tenant's daily total. (More than 200 rows is a shape failure, `400 VALIDATION_FAILED`, not this code.) The `params` member says which allowance and the figures, and `rows` carries the per-row results (6.8) |
| `HOST_PARTY_NOT_ALLOWED` | 422 | Only the consultant (including a PMC) or the project owner can host. The host organisation or the project's host participant is of any other type, a contractor among them (L-043) |
| `PARTY_TYPE_NOT_AVAILABLE` | 422 | The party type exists but its release is later than the running release, or it is out of scope (L-042) |
| `PARTY_TYPE_NOT_ALLOWED` | 422 | The inviter may not appoint that type, or the type breaks its class ceiling |
| `INVITATION_INVALID` | 422 | Merged. Every invalid, expired, used, revoked, locked or mismatched invitation, and any invitation of a tenant still `provisioning`. One answer (6.6) |
| `IDENTITY_ALREADY_LINKED` | 422 | The accepting identity already has a user row in this tenant |
| `LAST_TENANT_ADMIN` | 422 | The change would leave a tenant with no active admin |
| `ORGANISATION_DUPLICATE` | 422 | Same `(emirate, trade_licence_no)` in this tenant. Carries the existing id |
| `PROJECT_CODE_TAKEN` | 422 | Project code exists in this tenant |
| `TENANT_SLUG_TAKEN` | 422 | Operator plane only |
| `TENANT_SUSPENDED` | 422 | Tenant state is `suspended` or `retained`. A closed state blocking the request is a business rule, so it is 422. `403` stays for a caller who lacks the permission |
| `TENANT_READ_ONLY` | 422 | A write in `read_only` or `offboarding` |
| `RULE_PACK_UNAVAILABLE` | 422 | A selected jurisdiction has no installed pack |
| `DEPLOYMENT_PROFILE_MISMATCH` | 422 | The requested profile or region does not match this deployment |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same key, different body |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | A concurrent request with the same idempotency key. This is the only 409 added here besides `STALE_VERSION` |
| `OPERATOR_ACCESS_NOT_GRANTED` | 403 | A support session acts outside its grant, or after it expired |
| `REFERENCE_INVALID` | 422 | A body reference (organisation, participant) is missing or not visible (spec 01 R-46) |

Object-level misses follow R-38 and R-46: a path id that is not visible is `404 NOT_FOUND` with the same body as a missing record, and a body reference is `422 REFERENCE_INVALID`.

## 12. Data model changes

**No new global table in this design.** The global tables are four: the tenant registry, `identity_tenant`, the project-to-host-tenant index and `identity`, which ADR-0005 Amendment 1 (PR #42) defines and whose code arrives with the auth-session slice. This design adds none.

### 12.1 Registry and global functions

| Item | Change |
| --- | --- |
| `tenants` (the registry, assumed) | Add `slug`, `status`, `setup_state`, `host_class`, `host_party_type`, `deployment_profile`, `data_region`, `provisioned_by` (an operator reference, not a name), `status_changed_at`, `row_version`. Checks: `host_class IN ('developer','consultant')`; status and setup-state enums; unique `slug`. After the tenancy core lands, `pm_app` has no direct grant on it (functions only) |
| New functions, all `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `EXECUTE` revoked from `PUBLIC` | `registry_create_tenant(...)` (operator, returns the new id, no tenant argument), `registry_set_status(p_status)`, `registry_set_setup_state(p_state)`, `registry_mark_ready()` (app, monotonic `admin_invited` to `ready`), `tenant_status()` (app, reads `app.tenant_id`, returns status, host class and profile only), `purge_tenant_global_rows()` (operator). Every one except creation reads `app.tenant_id` and raises when it is null |
| Roles | `pm_registry` (NOLOGIN, created with SQL, owns the registry functions, holds the only write policies on `tenants`). `pm_operator` (login, created with SQL, `NOBYPASSRLS`, no table grants, `EXECUTE` on the operator functions). `pm_app` keeps its grants. Any change to `pm_app`'s `SELECT` on `tenants` is its own named migration |
| Fitness test | Adds every new function, including `registry_create_tenant` and `registry_set_status`, and the two roles to the reviewed allow-list with a reason each (T-13). Each registered function has a mutation test: changing its tenant check, its role check or its audit and outbox write makes a test fail. A function not on the list fails the test |

### 12.2 Tenant-scoped tables (class TEN unless noted)

| Table | Purpose |
| --- | --- |
| `tenant_profile` | 3.6 |
| `user_invitations` (extended) and `invitation_deliveries` (new) | 6.1 |
| `operator_access_grant` | 4.3: id, tenant, ticket reference, reason code, scope, requested by (operator reference), consenting user, second operator reference, `starts_at`, `expires_at`, `ended_at`, `status` |
| `tenant_export` | 9.3: id, requesting organisation, status, manifest reference, expiry |
| `invitation_batch_allowance` | 6.8: one atomic counter row per scope (inviter and hour, tenant and day) and window, incremented in the batch's commit transaction |

### 12.3 Changes to existing tables

| Table | Change |
| --- | --- |
| `users` | `status` (`invited`, `active`, `suspended`, `removed`; migration in 12.4). `identity_id` stays nullable. `(tenant_id, identity_id)` unique when present. **No server code path sets `identity_id` except invitation acceptance** (a lint rule and a test enforce it) |
| `organisation` | `kind` (`company`, `jv`), `access_mode` (`user`, `record_only`, and the value `tender_guest` that PR #92 reserves for tender bidders until award). `tenant_owned` and the licence fields as in spec 01 |
| `participant` | `is_host`, `access_mode`, `appointed_by_participant_id`, `invitation_id`, status enum. Unique `(project_id, organisation_id, party_type)`. Partial unique index for `is_host`. Check that a host participant is one of the host types of 3.5 (with the MEP and owner-appointment condition). **`project_members` requires `participants.access_mode = 'user'`**, enforced by a composite foreign key or a constraint trigger, so no user can be a member of a record-only participant. The 5-class `participants_party_type_valid` check is replaced (12.4) |
| `projects` | Status `Setup`, `Active`, `OnHold`, `Closed`, `Archived` (spec 01 5.5). Unique `(tenant_id, normalised code)` |

All new tables and columns follow the table-class rules (Amendment 2), composite tenant foreign keys, forced row-level security and the registry of table classes. The migrations are generated after the tenancy core, audit log and project structure slices merge, in that order (HANDOVER recommendation 1).

### 12.4 Named migrations

Numbers are taken at landing time, after the slices in HANDOVER recommendation 1. Each is one migration with a rollback note, as 0001 does.

| Migration (name only) | Content |
| --- | --- |
| `tenant_registry_and_operator_roles` | Registry columns, the `pm_registry` and `pm_operator` roles, the `INSERT` and `UPDATE` policies `TO pm_registry` only on `tenants`, **and `INSERT` policies `TO pm_registry` on `audit_event` and `outbox_event`** (merged 0004 gives `outbox_event` an `INSERT` policy for `pm_app` only, and `pm_registry` has policies on `tenants` only). Each new policy requires the tenant variable (`tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`) with no bypass and no `SELECT`, `UPDATE` or `DELETE`. `registry_create_tenant`, `registry_set_status`, `tenant_status`, `registry_mark_ready`, `purge_tenant_global_rows`, and their grants. Any change to `pm_app`'s `SELECT` on `tenants` is a separate migration of its own, named `tenants_app_select_change` |
| `invitations_purpose_and_delivery` | Extends `user_invitations` (`purpose`, `status`, `organisation_id`, `participant_id`, out-of-band columns, counters, encrypted e-mail) and adds `invitation_deliveries` |
| `users_status` | Adds `users.status` (`invited`, `active`, `suspended`, `removed`). Existing rows: a row with `identity_id` not null becomes `active`, a row with a null identity becomes `invited`, a soft-deleted row becomes `removed` |
| `party_types_v2` | **Replaces the 5-class `participants_party_type_valid` check** (and `organisations_party_types_valid`) with the type catalogue of PARTIES.md, and adds `participants.is_host`, `access_mode`, `appointed_by_participant_id`, the host check and the `project_members` access-mode check. **Old rows map to the default type of their class** (PARTIES.md "Old ids"): `developer` stays `developer`, `consultant` becomes `lead_consultant`, `contractor` becomes `main_contractor`, `subcontractor` becomes `domestic_subcontractor`, `supplier` stays `supplier`. `party_class` is derived. An administrator can retype a participant afterwards (an audited change) |
| `tenant_profile_and_access_grants` | `tenant_profile`, `operator_access_grant`, `tenant_export`, `invitation_batch_allowance` |

## 13. Permissions

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

Spec 01 section 3.3 owns the catalogue. **Existing strings used here:** `tenant:view`, `tenant:admin`, `organisation:view`, `organisation:create`, `organisation:edit`, `organisation:admin`, `user:view`, `user:invite`, `user:edit`, `user:suspend`, `user:admin`, `role:view`, `role:assign`, `project:view`, `project:create`, `project:edit`, `project:archive`, `project:admin`, `participant:view`, `participant:invite`, `participant:edit`, `participant:remove`, `audit_log:view`, `rulepack:view`, `calendar:edit`, `lbs:edit`, `signature:verify`.

**Missing strings requested** (the leader adds them to the catalogue and the role templates, R-34):

| String | Scope | Release | Held by (proposed) | Why |
| --- | --- | --- | --- | --- |
| `user:invite_batch` | T | R1 | Tenant admin only (not organisation admins) | Send a batch of up to 200 invitations (6.8). Single invitations stay under `user:invite` |
| `invitation:view` | T | R1 | Tenant admin, organisation admin (own organisation, A2) | List and see delivery state |
| `invitation:revoke` | T | R1 | Tenant admin, organisation admin (own) | Revoke. Resend uses `user:invite` |
| `participant:accept` | project | R1 | Organisation admin of the invited organisation | Accept an additional appointment in the app |
| `tenant:export` | T | R1 | Tenant admin | Request the host's export |
| `tenant:offboard` | T | R1 | Tenant admin | Request offboarding |
| `organisation:export` | T | R1 | Organisation admin (own organisation only, A2) | A guest exports its own party data |
| `operator_access:view` | T | R1 | Tenant admin, Read-only auditor | See support access to the tenant |
| `operator_access:consent` | T | R1 | Tenant admin only. Step-up | Approve or revoke a grant |
| `organisation_stamp:manage`, `organisation_signatory:manage` | T | R1 | Tenant admin, organisation admin (own) | **Coordinate with the digital signatures session.** Names are mine |
| `user_session:revoke` | T | R1 | Tenant admin | ADR-0011 D12 says this permission is added to the catalogue |
| `operator_tenant:view`, `operator_tenant:provision`, `operator_tenant:suspend`, `operator_tenant:offboard` | **O** | R1 | Operator roles only | Operator plane |
| `operator_invitation:reissue` | **O** | R1 | Operator provisioner | Re-issue a first-admin invitation |
| `operator_access:request`, `operator_access:approve`, `operator_access:review` | **O** | R1 | Operator support, security officer | Break-glass |

**Scope mark O.** A new scope mark for the operator plane, in the same sense as (T) and (G). It is in no party ceiling and no tenant role template. The contract test for templates (R-34, R-51) must fail if an (O) string appears in a tenant template.

**Party ceilings (R-51).** `invitation:*`, `participant:accept`, `organisation:export` and the stamp strings sit in no party ceiling except through the organisation admin and tenant admin roles, so the ceiling rule needs the same "tenant-level permissions" treatment as `audit_log:view` (spec 01 3.4.1).

## 14. Events and audit

### 14.1 Events

Thin events only (ADR-0013 D6): identifiers, enums, codes, versions and dates. No e-mail, no name, no token, no code. Existing events used: **E-07** `participant.status_changed` and **E-08** `project.status_changed`.

**Requested** (the leader adds them to the integration map). The envelope carries `tenant_id`, `project_id`, the actor and the correlation id, so payloads do not repeat them.

| Event | Trigger | Payload | Consumers |
| --- | --- | --- | --- |
| `tenant.provisioned.v1` | Transaction B commits | `host_class`, `deployment_profile`, `data_region` | Operator audit shipper, usage metering |
| `tenant.status_changed.v1` | Registry status changes | `status`, `previous_status`, `reason_code`, `effective_at` | Session and stream layer (close streams), job runner (skip or pause), outbox relay, notifications |
| `invitation.issued.v1` | Create or resend | `invitation_id`, `purpose`, `expires_at`, `attempt` | Notifications: read and delete the delivery row, render and send the S1 e-mail |
| `invitation.status_changed.v1` | Accepted, revoked, expired | `invitation_id`, `status` | Notifications (tell the inviter), My Work |
| `user.status_changed.v1` | Invited, active, suspended, removed | `user_id`, `status` | Session layer (D12 cache), policy cache invalidation |
| `project.created.v1` | Project insert | `emirate_profile`, `host_party_type` | Rules, calendars, dashboards |
| `operator_access.changed.v1` | Grant requested, consented, started, ended | `grant_id`, `scope`, `status` | Tenant banner, notifications, the `ST-21` reconciler |
| `tenant.export_ready.v1` | Export finished | `export_id`, `organisation_id` | Notifications |

### 14.2 Audit actions (identifiers and hashes only, R-37)

`tenant.provisioned`, `tenant.status_changed`, `tenant.profile_changed`, `invitation.created`, `invitation.batch_submitted`, `invitation.resent`, `invitation.revoked`, `invitation.accepted`, `invitation.failed_attempt`, `invitation.replay_attempt`, `invitation.expired`, `invitation.reported_misdirected`, `identity.linked`, `participant.invited`, `participant.status_changed`, `project.created`, `operator.access_requested`, `operator.access_consented`, `operator.access_started`, `operator.access_ended`, `operator.access_denied`, `tenant.export_requested`, `tenant.offboarding_requested`, `tenant.deleted`. An operator action writes both the platform audit log and, when it touches a tenant, that tenant's audit trail with both identities.

## 15. Slice plan and tests

### 15.1 Slices

| Slice | Content | Needs | Suggested worker |
| --- | --- | --- | --- |
| S1 | Contracts: problem codes, event contracts, permission requests, party-type catalogue constants from PARTIES.md, host-class rules, uniform-error helper | PR #62 merged | Sonnet |
| S2 | Registry columns and functions, `pm_operator` role, provisioning service and command-line job, idempotency, profile and region checks, rule-pack selection | Tenancy core, audit log | Sonnet |
| S3 | Extend `user_invitations`, add `invitation_deliveries`, create, resend, revoke, expiry sweeper, rate limits, the mail event and consumer hook. Demo deployments send invitation e-mail to the sandbox only | S1, outbox PR 1 and 2, notifications port | Sonnet |
| S4 | Accept flow: `pendingInvitation` in the session, step-up, e-mail binding, out-of-band code, link transaction, session rotation | S3, ADR-0011 session module, realm work (L-3) | Sonnet |
| S3b | **Batch invitations** (6.8): the batch route, the CSV and JSON parsing, the validation pass, the whole-batch rate check, the all-or-nothing commit, per-row results and audit, and the hand-over to the ADR-0015 planner | S3, ADR-0015 (PR #59) | Sonnet |
| S5 | Organisation directory, project creation with host participant, participant invitations, record-only parties, JV organisation, organisation admin first run | S3, project structure | Sonnet |
| S6 | Tenant resolver: status enforcement, picker and switcher integration, cache invalidation, background-job guards | S2, ADR-0011 | Sonnet |
| S7 | Operator plane: realm, guard, session, console routes, break-glass grants, reconciler | S2, S6 | Sonnet |
| S8 | Offboarding: state machine, per-organisation export job, purge, tombstone | S6, ADR-0019 | Sonnet |
| S9 | Web: host admin console, invitee screens, operator console, EN and AR strings, accessibility checks | S3 to S8 APIs | Sonnet |
| S10 | End-to-end journeys and the independent security review of S2 to S8 | All | Sonnet reviewer, mutation checks |

S2, S3 and S1 can start in parallel once their prerequisites merge. S5 and S6 run in parallel after S3. S7 and S8 run in parallel after S6. Each slice is one PR and meets `docs/ENGINEERING_STANDARDS.md` (tests, logging with tenant and request ids, no swallowed errors).

### 15.2 Test matrix

Unit, integration (Testcontainers, runs in CI only), API and end-to-end tests. "Mutation" means the reviewer breaks the guarded line and confirms the test fails.

| ID | Test | Layer |
| --- | --- | --- |
| TO-T01 | Provisioning twice with one idempotency key yields one tenant, one admin, one invitation. Same key and different body is `IDEMPOTENCY_KEY_REUSED` | Integration |
| TO-T02 | Two concurrent provisioning requests with one key: one wins, one gets `IDEMPOTENCY_IN_PROGRESS` | Integration |
| TO-T03 | A crash injected between transactions A and B leaves `provisioning`, and a repeat completes it without duplicates | Integration |
| TO-T04 | `deploymentProfile` or region different from the deployment's is `DEPLOYMENT_PROFILE_MISMATCH`. Production refuses a non-UAE region | Integration |
| TO-T05 | A contractor, subcontractor, supplier, verifier, financier, authority and operator class host is refused at schema, service, registry check and `participant` check. Each layer is tested alone by bypassing the one above it | Unit and integration |
| TO-T06 | `pm_operator` has no table privileges, `rolbypassrls = false` for `pm_app`, `pm_operator` and `pm_registry`, only `pm_registry` has write policies on `tenants`, and the function allow-list matches. Mutation tests for `registry_create_tenant` and `registry_set_status` | Integration (fitness) |
| TO-T06d | **Mutation:** dropping the `pm_registry` insert policy on `audit_event` or on `outbox_event`, or weakening its tenant check to allow another tenant's id, makes `registry_set_status` fail or a test fail. `pm_registry` cannot read or change either table | Integration (mutation) |
| TO-T06b | `registry_set_status` writes the audit row and the outbox row in its own transaction. A failure in either rolls the status back. Accepting an invitation while the tenant is `provisioning` returns the uniform `422 INVITATION_INVALID` | Integration |
| TO-T06c | Every `PATCH` and `PUT /tenant/profile` requires `If-Match`, returns the ETag and `rowVersion`, and returns `409 STALE_VERSION` on a stale one | API |
| TO-T07 | An operator session cannot call tenant routes and a tenant session cannot call operator routes | API |
| TO-T08 | The operator console response contains no tenant row content | API |
| TO-T09 | Token round trip: the mail worker decrypts the delivery row, sends, and deletes it. An expired undelivered row is removed. A resend kills the old token and creates a new delivery row | Unit and integration |
| TO-T10 | **Cross-tenant:** a valid tenant-A token presented with tenant B's id returns `INVITATION_INVALID` and writes nothing in either tenant | Integration |
| TO-T11 | **Cross-tenant:** a forged token naming tenant A with a random secret returns the same body and similar timing as an unknown token | Integration |
| TO-T12 | **Poisoning:** `POST /users` with `identityId`, and any admin route that could set `identity_id`, is `400`. No code path other than acceptance writes `identity_id` (a lint rule plus a test) | API and lint |
| TO-T13 | **Poisoning:** after tenant A's admin creates a user, `tenants_for_identity(victim)` is unchanged | Integration |
| TO-T14 | Acceptance writes `users.identity_id` and the `identity_tenant` row in one transaction. A fault injected between them leaves neither | Integration |
| TO-T15 | Two simultaneous accepts of one token: exactly one wins, one gets `INVITATION_INVALID`, and one `identity_tenant` row exists | Integration |
| TO-T16 | Expiry at the boundary with an injected clock. A late sweeper does not extend the token. A resend never passes `max_expires_at` | Unit |
| TO-T17 | Resend limits, create limits, per-IP accept limits and the five-failure lock. A resend unlocks | API |
| TO-T18 | **Enumeration:** every invalid case returns a byte-identical `INVITATION_INVALID` body. Inviting an address with an existing identity looks the same as a new address | API |
| TO-T19 | The platform-wide recipient limit delays the send, shows `delayed` to the inviter and never returns a different status | Integration |
| TO-T20 | Step-up: a stale `auth_time` or a low `acr` is `STEP_UP_REQUIRED`. A federated assertion of `acr` is ignored (T-43) | API |
| TO-T21 | Out-of-band code: wrong code five times locks. The code of one invitation does not open another | API |
| TO-T22 | E-mail binding: a mismatched verified address is refused. An unverified address is refused. The binding does not run a lookup by e-mail anywhere | API and unit |
| TO-T23 | Token never appears in logs, audit events, outbox rows, URLs or error bodies (log and DB canary) | Integration |
| TO-T24 | A subcontractor admin inviting into the host's organisation or another party is refused. An inviter cannot grant a permission it lacks | Policy |
| TO-T25 | Last tenant admin cannot be suspended or removed | API |
| TO-T26 | Project creation inserts the host participant and calls `register_project_host` in one transaction. A fault leaves neither | Integration |
| TO-T27 | The party catalogue matrix: every type refuses an appointer that PARTIES.md does not allow. `fm_operator` and types of later releases are refused | Unit |
| TO-T28 | **Every** record-only type in PARTIES.md creates an organisation and a participant and no user and no invitation. The database refuses a `project_members` row for a record-only participant. The test iterates the catalogue, so a new record-only type is covered automatically | API and integration |
| TO-T29 | **Guest with several hosts:** one identity with user rows in tenants A and B gets both in the picker. No query reads two tenants' rows together (the query log shows one tenant context per statement) | Integration |
| TO-T30 | Suspension: the next request is `TENANT_SUSPENDED` within the cache bound. The identity's other tenant still works. Streams close. Queued jobs skip | Integration |
| TO-T31 | **Export visibility:** a host export contains no guest PRV row and no CON row of a contract the host is not a party to (seeded with a domestic subcontract price: assert the price and any sum with it are absent). A guest export contains its own party data only | Integration |
| TO-T32 | Deletion removes the tenant's `identity_tenant` and project-index rows and leaves other tenants' rows. A restore re-applies the tombstone | Integration |
| TO-T33 | Break-glass: no access without consent and a second operator. Expiry ends access on the next request. Every action carries both identities. The reconciler flags an unmatched session | Integration |
| TO-T34 | `view_as_readonly` masks S2 to S4, refuses downloads, exports and signatures, and returns **no CON or PRV row** (seed a subcontract price and a party-private note and assert both are absent). A host's consent changes nothing here | API |
| TO-T35 | Onboarding module and the demo module do not import each other (dependency rule) | Lint |
| TO-T36 | Every new route declares a permission. Every new string exists in the catalogue. No (O) string in a tenant template | Boot test and contract test |
| TO-T38 | **Demo e-mail:** with `DEPLOYMENT_PROFILE=demo` an invitation e-mail reaches the sandbox transport and no other, whatever the recipient address. A start-up with a demo profile and a real transport fails. A production profile with the sandbox transport fails | Integration |
| TO-T39 | **Batch atomicity:** a batch with one refused row among 200 writes nothing (no user, invitation, audit, outbox or counter change) and returns `INVITATION_BATCH_REJECTED` with every row's result. A fault injected at commit rolls back all rows and the allowance counter | Integration |
| TO-T40 | A batch of 200 valid rows creates 200 users and 200 invitations, one audit event per row with the same `batchId`, and no raw token in any response, log or event | Integration |
| TO-T41 | The same `Idempotency-Key` and rows replay the stored `201`. **Replay after success:** a retry of a committed batch (the client timed out and sent it again) returns the stored `201` and not `INVITATION_EMAIL_IN_USE` for its own addresses or `INVITATION_BATCH_LIMIT_EXCEEDED` for its own consumed allowance, and writes and counts nothing. The same key with other rows is `IDEMPOTENCY_KEY_REUSED`. A rejected batch is not stored and a corrected resubmission succeeds | API and integration |
| TO-T42 | **Batch allowance:** a fourth batch by one inviter within the hour and a batch that would take the tenant over 1,000 in a day are each refused whole with `INVITATION_BATCH_LIMIT_EXCEEDED`, with `params` naming the allowance **and** `rows` carrying the per-row results (including a row refused in the same request). A refused or rolled-back batch leaves every counter unchanged, both scopes are updated in one transaction, the counter rows are created with `ON CONFLICT DO NOTHING` (a first batch of the hour and two concurrent first batches both work), two concurrent batches cannot both pass a limit, and batch rows leave the single-invitation limit (30 per hour) untouched. Time is injected for the window edges | Integration |
| TO-T43 | Shape failures are `400 VALIDATION_FAILED` with row paths: 201 rows, bad syntax, a CSV formula cell, a non-UTF-8 file and a missing header. Per-row business refusals keep their own codes in `rows`: a role the inviter does not hold (`FORBIDDEN`), an organisation of another tenant (`REFERENCE_INVALID`), a duplicate address inside the batch, an address already used in the tenant (`INVITATION_EMAIL_IN_USE`) | API |
| TO-T44 | `INVITATION_EMAIL_IN_USE` (6.6) is returned by the single route and the batch route for an address of any organisation in the tenant, never reads another tenant's rows, and for an organisation admin on the single route the body is identical whichever organisation holds the address | API |
| TO-T45 | The tenancy module has no import of a mail transport. E-mails for a batch are produced only through `invitation.issued.v1` and the ADR-0015 planner (dependency rule and an integration test with a fake planner) | Lint and integration |
| TO-T46 | The CSV parser handles a byte-order mark, quoted commas, Arabic names and right-to-left text, and rejects a non-UTF-8 file and a missing header | Unit |
| TO-T47 | Only a holder of `user:invite_batch` can call the batch route. An organisation admin who holds `user:invite` is refused with `FORBIDDEN`. A tenant admin who holds it can send, and the per-row checks still run for every row | API and policy |
| TO-T48 | The idempotency fingerprint is over the parsed rows: the same rows as JSON and as CSV replay the same stored response, a reordered row set is a different fingerprint, and a changed value is `IDEMPOTENCY_KEY_REUSED` | API |
| TO-T37 | End to end (Playwright, EN and AR, RTL): operator provisions, first admin accepts with code, creates a project, invites a contractor, the contractor accepts and lands on the picker. Axe checks pass on every screen in 10 | End to end |

## 16. Threat model mapping

| Threat | Where it is closed |
| --- | --- |
| T-01 stolen session or token | Step-up on acceptance and on tenant switch, session rotation (6.4, 8) |
| T-03 privilege escalation by delegation | Inviter holds every permission it delegates (6.7, 7.3) |
| T-11 federation | R1 accepts platform-realm accounts only. Binding by token and `sub`. No e-mail linking (6.4, 6.7) |
| T-12 invitations and memberships | Uniform answers, single use, expiry, scoped inviters, audit with both identities (6) |
| T-13 RLS bypass | Allow-list for the new functions and role. Composite foreign keys (12) |
| T-14 mis-set tenant context | Token tenant opens scope before lookup. Suspension checked per request (6.2, 9.2) |
| T-16 confused deputy in jobs | The sweeper, the reconciler and the export job run under the tenant's scope (6.5, 4.3, 9.3) |
| T-17 cross-tenant caches | Client cache cleared on every switch (8) |
| T-27 operator and insider access | Separate plane, no table grants, break-glass with consent and four eyes, platform audit log, reconciler (4, 5) |
| T-43 authentication strength from a tenant IdP | Platform-realm `acr` only (6.4) |
| T-44 restore across tenants | Deletion tombstone (9.4) |
| D-05 party scope | The host cannot export guest PRV or CON rows (9.3) |
| D-14 audit versus erasure | The audit log never holds an address or name (14.2) |

## 17. Deviations, assumptions and unverified facts

1. **Names assumed.** `pm_operator`, `pm_registry`, the registry and operator function names other than the merged ones, `tenant_profile`, `invitation_deliveries`, `operator_access_grant`, `tenant_export`, `is_host`, `access_mode`, `kind`, `pendingInvitation`, and the `__Host-pm_op_sid` cookie. The merged names (PR #78) are used as merged, and the first implementing slice reconciles the rest.
2. **`registry_create_tenant` takes no tenant argument but also does not read `app.tenant_id`,** because the tenant does not exist yet. I read the "no tenant argument on any write function" ruling as applying to writes on an existing tenant. Every other registry write function follows it. The leader confirms (question L-4).
3. **`pm_registry` and `pm_operator`.** The leader review sets `pm_registry` (NOLOGIN) as the owner of the registry functions, with write policies on `tenants` for it only. I keep `pm_operator` as the login role that holds `EXECUTE` on them, so a compromise of the app pool cannot create or suspend tenants.
4. **Spec 01 section 8.1 conflicts.** Steps 1 and 2 describe a main contractor's PM signing up and creating a tenant. L-043 and TO-D1 replace that with operator provisioning of a developer or consultant host. Spec 01 needs an edit.
5. **ADR-0005 Amendment 3 conflicts** (7.3): "the host is the lead partner's tenant" no longer holds for a JV of contractors.
6. **ADR-0011 extensions needed:** `pendingInvitation` in the login transaction and the session record, `invitation` in `POST /api/auth/login/start`, and the merged function names `register_identity_tenant` and `unregister_identity_tenant`.
7. **PARTIES.md and Amendment 4 are in PR #62, ADR-0012 and ADR-0013 in PR #52, Amendments 1 to 3 in PR #42.** None is on `main` yet. I read them from the PR branches. If they change, sections 3.5, 7.3 and 13 change with them.
8. **ADR-0019 does not exist yet.** Section 9.4 states needs and questions only.
9. **UNVERIFIED:** Keycloak 26.8.2 support for registration that is reachable only from an invitation (6.7). The behaviour of Keycloak sessions after a user is disabled in its console is already UNVERIFIED in ADR-0011 D5. The product defaults in this design (lifetimes, limits, 30-day periods) are proposals marked configurable. They are not legal requirements. No external source was consulted, because every constraint here comes from the repository's own documents.
10. **Not designed:** payment and billing for tenants, plan tiers, the host-change migration of a project between tenants (spec 01 4.5 and question 2), and e-mail template design beyond "S1 only".

## 18. Open questions

### For the owner (business)

1. **Question g, who runs the servers for a host.** Plain words: when a client signs, do we run its servers, or does it? If a **consultant** runs its own servers, its IT staff could technically read the main contractor's subcontract prices, which your own rule (L-039) says a consultant must not know. The same is true for an owner's IT staff reading what the contractor keeps from the owner. Contracts and logs deter this. Only our running the servers, or extra encryption (section 5.3), reduces it. Which do you want for the first clients?
2. **Self sign-up.** Are tenants created by us after a sales conversation only (this design), or should a developer or consultant be able to start a trial alone? The second needs a way to prove the company is a developer or consultant.
3. **MFA for everyone.** This design asks every invitee, including a foreman on a phone, to enrol MFA when accepting. The alternative is MFA only for admin roles (the spec minimum). Which for the pilot?
4. **Number of admins.** Do you accept that every host must name at least two tenant admins?
5. **Guests who work for several hosts** re-enter their company details for each host (Amendment 1). Accept for the pilot?
6. **Exit notice.** Is 30 days' notice to guests before a host's data is archived or deleted acceptable?

### For the leader (technical)

- **L-11.** Under 6.6, an organisation admin who invites an address that belongs to another organisation of the tenant gets `INVITATION_EMAIL_IN_USE`, which tells them that address exists elsewhere in the tenant. The design returns an identical body whichever organisation holds it. Accept this, or make the organisation-admin case a silent no-op?
- **L-10 (answered by the leader).** Single invitations keep 30 per inviter per hour. Batches have a separate configurable allowance (200 rows per batch, 3 batches per inviter per hour, 1,000 invitations per tenant per day), and only tenant admins hold the batch permission (6.8).
- **L-2.** Extend ADR-0011 with `pendingInvitation` (6.4), or use the in-memory fallback?
- **L-3.** Realm approach for invitation-only registration, and whether it needs a custom Keycloak authenticator (6.7). Also whether R1 supports federated customer identity providers at all (GOV-25 asks for SSO).
- **L-4.** Confirm the reading of the "no tenant argument" ruling for `registry_create_tenant` (17, item 2). The role split is settled by the review (17, item 3).
- **L-5.** Does the money-field encryption (5.3 options 3 and 4) need an ADR now, and is option 2 plus 3 the R1 stance?
- **L-6.** ADR-0019 questions (9.4): who holds the archive, guest exports after the host's exit, and a guest's erasure right while the host's retention continues.
- **L-7 (answered in the review).** A main contractor may invite its own subcontractors without host approval, because it is its own supply chain (L-039). The host sees the participant list, can suspend a participant, and every invitation is audited (7.3).
- **L-8.** Should the operator plane be mountable at all in a client production deployment, or only a command-line job (4.1)? The design supports both.
- **L-9.** Do the demo deployments need an onboarding demo (a prospect watching provisioning)? The design says no and keeps the modules apart (3.7). Tell the demo session if the owner wants it.
