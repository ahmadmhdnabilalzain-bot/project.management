# Demo persona entry and the synthetic demo project

- **Status:** Proposed. Written by a worker session for owner instruction L-041. The leader reviews it, wires the dataset check into `make governance` and CI, and records the decisions in ADR-0012 or an amendment.
- **Ledger:** L-041 (the demo: type a project name, pick a party, a company and a role, land on a persona dashboard with realistic data), L-031 (demos run on Render and Neon, production per client), L-038 and L-039 (every party has a dashboard, and commercial values follow the contract), L-040 (authorities are record-only).
- **Reading order:** section 1 is the whole design on one page. Sections 2 to 6 are the screens, the guard, the API, the sandbox and the dataset. Section 7 is the threat analysis, section 8 the tests, section 9 the decisions with alternatives, section 10 open questions.
- **Files:** the dataset is `docs/design/demo-seed/` (YAML, `seed.schema.json`, `deny-list.txt`). The checker is `scripts/check_demo_seed.py`, with tests in `scripts/tests/test_check_demo_seed.py`.

## 1. The design on one page

1. A visitor opens the demo, types a project name and presses enter. They pick a **party type**, then a **company**, then a **role** (a persona such as the main contractor's project manager; a subcontractor company has none, section 2.1), and land on that persona's dashboard.
2. Every visit gets its **own sandbox**: a fresh copy of the template project, loaded into its **own tenant**. RLS then isolates visitors from each other with no new isolation mechanism. A sandbox is capped in number, rate-limited and **expires after 24 hours**.
3. Persona sign-in creates a **normal ADR-0011 session** for a synthetic user in the sandbox tenant. The web app alone never grants anything. The policy service decides every request, as for any user.
4. The entry **exists only when `DEPLOYMENT_PROFILE=demo`**. It is switched off in six independent layers (section 3). Production refuses to start if the demo flag is present at all.
5. The dataset is **fictional and checked mechanically**: no real firm names (a deny-list that is folded against zero-width, homoglyph and run-together tricks), only `example.com` emails, no phone numbers, every reference resolves, and the story (about 55% progress, one slipping milestone, a late delivery, a ceiling that blocks the CCTV install) is enforced.
6. Subcontract money stays visible only to that subcontract's two parties (L-039), so the demo also shows the permission model working.
7. The sandbox is **hosted by the developer** (L-043), whose Project director holds the host-level project role. No persona is a tenant administrator (section 6.6).

## 2. Screen flow

```mermaid
flowchart TD
    A["Screen 1: Project name<br/>type a name, press enter"] -->|"POST /api/demo/projects"| B{"Name valid and<br/>capacity free?"}
    B -->|"invalid"| A1["422 DEMO_PROJECT_NAME_INVALID<br/>message on screen 1"]
    B -->|"rate limited or full"| A2["429 or 503 with Retry-After<br/>friendly wait message"]
    B -->|"ok: sandbox created or resumed"| C["Screen 2: Party<br/>party types grouped by tier"]
    C --> D["Screen 3: Company<br/>companies of that party type"]
    D --> E["Screen 4: Role<br/>personas of that company"]
    E -->|"POST .../personas/:id/session"| F["Landing: the persona's dashboard<br/>/projects/:projectId/dashboard"]
    F -->|"banner: Switch persona"| C
    F -->|"banner: Start over"| A
```

| Screen | What the visitor sees | Data source | Notes |
| --- | --- | --- | --- |
| 1. Project name | One text field, a hint ("try Larkspur Heights Tower"), the permanent demo banner | `GET /api/demo/config` | The name is only a label (decision D-2). Enter submits. |
| 2. Party | Party types in the four owner tiers (ownership, consultancy, execution, verification) with one line each. Types with no login (authorities, testing lab, suppliers, and subcontractors, L-061) are shown greyed out with "records kept by the main contractor" | `GET .../directory` | Teaches the L-040 rule instead of hiding it. |
| 3. Company | The fictional companies of that type, one card each (name, trade) | same | A type with one company skips this screen only when the visitor chose "quick start" (a keyboard shortcut), never by default. |
| 4. Role | The personas of that company: role title, person name | same | Roles are the spec 01 section 3.4.2 role templates (ids in the checker). |
| Landing | The party type's default dashboard (PARTIES.md section 3), filtered by the persona's permissions | The normal API, as a normal user | The banner stays on every page, with "Switch persona" and "Start over". |

The banner text (proposed): "DEMO: synthetic data only. Do not enter real or confidential information. This sandbox is deleted 24 hours after it was created." It is rendered by the shell from `GET /api/demo/config`, is not dismissible and is not part of any persona's permission.

### 2.1 Portals and party-first sign-in (L-061, RULINGS §14)

The product has three portals: client side (developer, PMC, cost consultant), consultant (lead, supervision and design consultants) and main contractor (main and enabling contractors). Each has its own navigation, landing dashboard and widget set from one codebase and the module registry.

- The product's sign-in page asks for the party first, then user name and password. The party choice only sets the look and the destination. The account decides the party and the rights, and the choice never appears in an authorisation decision.
- A person who picks the wrong party gets a clear message after signing in and is sent to their own portal.
- In the demo, Screen 2 groups the party types under the three portals, and a persona lands in its own portal.

**Record-only subcontractor companies.** Subcontractors have no login. Their companies are listed greyed out, and their stories (sections 6.8 and 6.9) are entered by the main contractor's personas. The dataset has no subcontractor persona, and the checker refuses a login for a record-only company. The people of those companies stay on the organisation chart and among the worker records, kept by the main contractor.

## 3. The profile guard: six layers

`DEPLOYMENT_PROFILE` is `local`, `demo` or `production` (validated at startup). ADR-0012 (PR #52) introduces the setting, but its text lists the values `demo` and `production` only, with a start-up check that production refuses the demo value. The leader's instruction and this design use three values, `local`, `demo` and `production`. ADR-0012 should add `local` to its list when it is amended (open question 5). The demo entry has its own flag, `DEMO_PERSONA_ENTRY`.

| Profile | `DEMO_PERSONA_ENTRY` | Startup result |
| --- | --- | --- |
| `local` | unset | Starts. No demo routes. |
| `local` | set (any value) | **Refuses to start** (decision D-3). A developer who needs the entry runs the demo profile on the local stack. |
| `demo` | `true` | Starts with the entry on. |
| `demo` | unset or `false` | Starts with the entry off (a demo of the normal Keycloak login). |
| `production` | **present, any value** (even `false`) | **Refuses to start**, with an error naming the variable. Presence is refused, not truthiness, so a half-copied demo configuration is caught too. |

| Layer | Mechanism | What it stops |
| --- | --- | --- |
| L1. Config validator | The single config module (ADR-0004, fail-fast schema) rejects the table rows above. It runs before any module is built. | A wrong or mixed-up environment. |
| L2. Module composition | `AppModule` imports `DemoModule.forConfig(config)`. The factory returns an **empty module** unless the profile is `demo` and the flag is `true`. No controller is registered, so every `/api/demo/*` path answers the framework's ordinary `404`, identical to an unknown path. | A route that exists but is "disabled". |
| L3. Route guard | Every demo controller carries `DemoProfileGuard`, which reads the frozen config and answers `404`. | A future change to L2 that registers the module too widely. |
| L4. Session layer | `SessionService.createDemoSession()` asserts the profile. Session validation **rejects any session whose `authMethod` is `demo_persona`** unless the profile is `demo`. The BFF callback of ADR-0011 never creates one. | A demo session record surviving in, or copied into, a real session store. |
| L5. Database marker | A single-row `deployment_marker(profile)` is written by demo bootstrap. Startup compares it: `demo` boots only against a database marked `demo`, and `production` refuses a database marked `demo`. The sandbox registry (section 5.1) lives in a **demo-only migration set** (`migrations/demo/`). Production start asserts `to_regclass('demo_sandbox') IS NULL`. | A demo build pointed at a real database, or the reverse. |
| L6. Delivery and web | The production Helm chart's `values.schema.json` has `additionalProperties: false`, so the flag cannot be set. A CI check fails if `DEMO_PERSONA_ENTRY` appears in any manifest other than the demo blueprint. The web app loads its demo chunk only after `GET /api/demo/config` returns `enabled: true`, and that chunk grants nothing. | A leaked or copied configuration, and any belief that the front end is a control. |

Even if all of L1 to L4 failed, no real tenant is reachable: the only path from a persona request to a `tenant_id` is the demo registry (section 5.1), which does not exist in a production database (L5).

## 4. API routes

All demo routes are under `/api/demo`, never under `/api/auth`, so the ADR-0011 module stays free of demo logic. Responses use Problem Details like the rest of the API. State-changing routes need the ADR-0011 D4 CSRF header and are rate-limited and audited (ADR-0011 D11).

| Route | Purpose | Guard and limits |
| --- | --- | --- |
| `GET /api/demo/config` | `{enabled, bannerText, sandboxTtlHours, featuredProjectName}` for the shell. Anonymous. | L2 and L3. Cached for 60 seconds. |
| `POST /api/demo/projects` `{name}` | Normalise and validate the name (section 5.4). Create a sandbox, or resume the caller's live one. Sets `__Host-pm_demo`. Body also carries `turnstileToken` and an optional `invite`. Returns `{sandboxId, projectName, expiresAt}`. | Turnstile check, 5 creations per IP per hour, at most 2 live sandboxes per visitor cookie, global cap (section 5.3). |
| `GET /api/demo/sandboxes/:sandboxId/directory` | Party types, companies and personas of the sandbox. | The visitor cookie must own the sandbox, else `404`. |
| `POST /api/demo/sandboxes/:sandboxId/personas/:personaId/session` | Create an ADR-0011 session for that persona and set the session cookie. Returns `{redirectTo}`. A second call replaces the session (a new session id). | Owner cookie, 30 requests per minute per IP. The persona must belong to the sandbox's seed. |
| `DELETE /api/demo/sandboxes/:sandboxId` | "Start over": expire and purge the caller's sandbox now. | Owner cookie. |

New problem codes (to add to `PROBLEM_CODES`, ADR-0011 D10): `DEMO_PROJECT_NAME_INVALID` (422), `DEMO_CAPACITY_REACHED` (503, with `Retry-After`), `DEMO_SANDBOX_EXPIRED` (410). Rate limiting uses the existing `RATE_LIMITED` (429). A sandbox owned by someone else, and one that never existed, are both `404`, indistinguishable.

**Client address behind Render's proxy.** Every per-IP limit needs the real client address. The API trusts a fixed number of proxy hops, configured as `TRUST_PROXY_HOPS` (the code's default is 0; the demo sets 1), and takes the client address from `X-Forwarded-For` **counting from the right**: the entry appended by the last trusted hop. It never takes the leftmost entry, which the client controls. If Render's edge adds a second hop (for example a CDN in front of the proxy), the value is 2. Which it is on Render is **UNVERIFIED** and is confirmed at demo set-up by test T-27 below. If the number of hops is wrong in either direction the limits are weaker (too few hops trusted gives one shared address to every visitor, too many lets a forged header through), so the test is part of the demo build, not optional.

**Bot check (Cloudflare Turnstile) is a stated mitigation, required before the demo URL is public.** `POST /api/demo/projects` takes a `turnstileToken` that the API verifies server side before any sandbox work, when `DEMO_TURNSTILE_ENABLED=true` (the demo profile validator requires it to be true outside local testing). Clearing cookies resets the per-cookie limit, and a scripted client can rotate addresses, so without a bot check a fleet could fill all 150 sandboxes. Turnstile raises the cost of that. **Reserved capacity**: 30 of the 150 slots are reserved for requests that present a valid invite code (a long random value the owner puts in the demo link, compared by hash). A bot fleet can then never lock out a sales call. Residual risk after both: a determined, paying attacker can still exhaust the unreserved 120 slots for 24 hours. That is accepted for a synthetic demo (the cost is lost convenience, not data).

### 4.1 What a persona sign-in does

```mermaid
sequenceDiagram
    participant W as Web app
    participant A as API (demo module)
    participant R as Sandbox registry
    participant S as Session store (ADR-0011)
    W->>A: POST /api/demo/sandboxes/:id/personas/:pid/session (cookie pm_demo, CSRF header)
    A->>R: demo_sandbox_resolve(sha256(visitor token), :id)
    R-->>A: tenant_id and expiry (or nothing: 404)
    A->>A: check :pid is a persona of this sandbox and the sandbox is not expired
    A->>S: create session: identityId of the synthetic identity, activeTenantId, userId, authMethod demo_persona, acr demo, absolute expiry capped at the sandbox expiry
    A-->>W: 200 redirectTo, Set-Cookie session id (new id, old one destroyed)
    Note over A: audit event demo.persona.signed_in with sandboxId, personaId, sidHash. No typed text.
```

- **Synthetic identity.** Each persona of each sandbox gets its own global `identity_id`, issuer `urn:pm:demo`, subject `<sandboxId>:<personaId>`. It is linked to one tenant only (the sandbox), so `tenants_for_identity()` returns exactly one tenant, and the project picker never shows another visitor's project.
- **No Keycloak user** exists for a demo persona, so a demo persona cannot sign in anywhere else.
- **`acr = demo`** is below every step-up level (ADR-0011 D5). Personas hold no administrator role (the checker refuses `tenant_admin` and `read_only_auditor` as persona roles), so nothing in the demo needs step-up.
- **Lifetime.** The session's absolute expiry is the smaller of the ADR-0011 value and the sandbox expiry. Idle expiry is the ADR-0011 value.
- **After sign-in the persona is an ordinary user.** The policy service, RLS, the CON rule for commercial records (L-039) and rate limits all apply unchanged. That is what makes the demo convincing, and it is also why the demo adds no privileged path.

## 5. The sandbox

### 5.1 Is a sandbox its own tenant? Yes (decision D-1)

A sandbox is one tenant, hosting one project, with all the template's organisations as participants (the model ADR-0005 already uses: one host tenant, other organisations as participants).

- **Why.** RLS on `tenant_id` is the isolation mechanism the whole platform already proves in tests. A sandbox-per-tenant reuses it, so "a visitor never sees another visitor's data" is the existing guarantee and not a new one. Purge is also tenant-scoped.
- **What the tenant rule does not do here.** All parties share the host tenant, so tenant RLS alone does not keep a subcontract's money to its parties. RLS does that through the contract-party rule (`contract_party`, RULINGS §8, L-055 m), with the policy service on top. The demo therefore exercises exactly the production mechanism for that rule.
- **Registry without a global table.** ADR-0005 allows no global tables and no cross-tenant reads. The registry follows the `identity_tenant` pattern of ADR-0011 D7: a narrow table owned by `pm_migrator`, no grants to `pm_app`, and `SECURITY DEFINER` functions with a pinned `search_path`:
  - `demo_sandbox_register(sandbox_id, tenant_id, visitor_token_hash, name_hash, expires_at)`;
  - `demo_sandbox_resolve(visitor_token_hash, sandbox_id) RETURNS tenant_id, expires_at` (returns nothing for a wrong owner);
  - `demo_sandbox_count_live()`, `demo_sandbox_expired(now, limit) RETURNS SETOF sandbox_id and tenant_id` (used by the purge job only).
  - They exist only in the demo migration set and are granted to a dedicated `pm_demo` role (L5). The table holds a **hash** of the visitor token, a **hash** of the typed name and timestamps. It holds no name text.
- **Cost.** One tenant row, about 25 identities and a few hundred rows per sandbox. That is small next to the cap (section 5.3).

### 5.2 Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Creating: POST /api/demo/projects (checks pass)
    Creating --> Live: tenant, users and seed rows committed in one transaction
    Creating --> [*]: failure rolls back, nothing remains
    Live --> Expired: 24 hours after creation, or DELETE by the visitor
    Expired --> Purged: purge job deletes the tenant's rows and files
    Purged --> [*]
```

| Step | What happens |
| --- | --- |
| Create | Validate and normalise the name. Check rate limit, per-cookie limit and the global cap. In one transaction: create the tenant (tenancy module), create the project and its template roles, load the seed (section 6.3), write the registry row. Set `__Host-pm_demo` (a 256-bit random token, `HttpOnly; Secure; SameSite=Lax; Path=/`). Audit `demo.sandbox.created` with `nameHash` and `nameLen`. |
| Resume | The same cookie and the same normalised name returns the existing live sandbox. |
| Expire | At `created_at + 24 h` (no extension, decision D-5) the registry resolves the sandbox as expired. Requests answer `410 DEMO_SANDBOX_EXPIRED` and its sessions are revoked through the ADR-0011 session store. |
| Purge | A job every 5 minutes takes expired sandboxes and, for each, sets the tenant context and deletes the tenant's rows and its S3 prefix, in dependency order, then drops the registry row. It is idempotent (a half-done purge is finished by the next run) and writes one `demo.sandbox.purged` event. |
| Backstop | The demo database is a Neon branch. A **weekly reset from a clean branch** removes anything the job missed. An alert fires if any sandbox is more than 2 hours past expiry. |
| Audit rows | The audit log is append-only and blocks DELETE for every role. The demo does **not** relax that. **Accepted explicitly (AR-1):** audit rows of expired sandboxes remain in the demo database until the weekly branch reset. They hold identifiers and hashes only (no typed text, no personal data, synthetic ids), and the per-sandbox row quota bounds how many a sandbox can create. The demo database holds no client data, so the retention rule has no privacy cost here. |

### 5.3 Caps and limits (proposed numbers, all configuration)

| Limit | Value | On breach |
| --- | --- | --- |
| Sandbox creations per IP | 5 per hour | `429 RATE_LIMITED` |
| Live sandboxes per visitor cookie | 2 | The oldest is not evicted: `429` with a hint to use "Start over" |
| Live sandboxes in total | 150, of which 30 are reserved for invite links | `503 DEMO_CAPACITY_REACHED` with `Retry-After: 300` |
| Sandbox lifetime | 24 hours from creation, no extension | `410` |
| Persona sign-ins per IP | 30 per minute | `429` |
| Rows a visitor may add to a sandbox (beyond the seed) | 5,000 | `413`-style `QUOTA_EXCEEDED` (the existing per-tenant quota of threat T-42, set low for demo tenants) |
| Attachments per sandbox | 20 MB in total, 2 MB each, PDF, PNG and JPEG only | Existing attachment rejection (ADR-0007). Files still pass the scan pipeline. |
| Typed name | 3 to 60 characters | `422 DEMO_PROJECT_NAME_INVALID` |

Sizing check (**UNVERIFIED**, to measure in the demo build): 150 sandboxes at roughly 1,000 rows each is about 150,000 rows, small for a Neon project. The numbers exist to bound abuse, not to ration real visitors. A **pre-warmed pool** of ready sandboxes is a later optimisation if cloning takes more than 3 seconds at the 95th percentile (decision D-6).

### 5.4 The typed project name

1. **Normalise:** Unicode NFC, trim, collapse internal whitespace to one space.
2. **Validate:** 3 to 60 code points. Allowed: letters (any script, so Arabic works), digits, combining marks, space and `- _ . & ' ( )`. Everything else is refused, including every control character, the bidirectional overrides (U+202A to U+202E, U+2066 to U+2069), angle brackets and quotes. The same character test is applied to every string in the dataset (rule TEXT).
3. **Store as data, never as markup.** It becomes `project.name` and the tenant's display name. React escapes it on render, there is no `dangerouslySetInnerHTML`, SQL is parameterised, generated PDFs and exports escape it, and file names built from it use the sanitiser of ADR-0007.
4. **Never logged raw.** Logs, traces, metrics labels and audit events carry `nameHash` (first 8 hex characters of SHA-256) and `nameLen`. The redaction list of the API's logger gains the field name `name` for `/api/demo` routes, and a test asserts it (section 8).
5. **Known versus unknown names.** The featured name "Larkspur Heights Tower" (and its aliases in the dataset) is the name the owner demos. It is matched after normalisation, case-insensitively, only to choose the **suggested** label. It does not select shared data: every visit gets its own clone (decision D-2). An unknown name gets the same clone under the typed label.

## 6. The dataset

### 6.1 The story

**Larkspur Heights Tower** is a ground-plus-10 residential building (one basement and a podium car park, about 140 apartments) in Jumeirah Village Circle, Dubai, 12 months into a 22-month programme and **54.5% complete against a plan of 60.9%**. Structure is nearly finished, the facade is behind (the one **slipping milestone**: building enclosure, 20 days late), and fit-out has started on the lower levels. Handover to the developer is planned 290 days from the clone day. All dates in the dataset are offsets from the clone day, so the story is always current.

**The cross-party blocker.** The L7 to L9 ceiling is not ready, so the CCTV cameras cannot be installed. The cause chain, as four open blockers (and one resolved). A fifth open blocker, blk-006, is the overdue owner decision on the door hardware finish (section 6.9): the MEP ceiling void inspection (booked, not yet passed) holds the ceiling contractor, whose unfinished ceiling holds the CCTV subcontractor. A CCTV submittal sits at "approved with comments" with two open comment actions (camera height against the ceiling level, void clearance) that **block resubmission**, and the ELV conduit delivery is late. A visitor signing in as the CCTV subcontractor's project manager sees all of this on one dashboard, which is the point of the demo.

### 6.2 What the dataset contains

| Group | Content |
| --- | --- |
| Companies | 27, all fictional, covering every **R1 party type** of the catalogue and the full party set of the G+10 reference project (L-045): the developer, the PMC, the cost consultant (PQS), the main consultant (architecture) with a structural design sub-consultant, an MEP consultant (appointed directly by the owner) and a supervision consultant, the main contractor and the MEP contractor (both appointed directly by the developer), and subcontractors by system: fire, CCTV and security (nominated), HVAC, plumbing, electrical boards, lifts (nominated), facade, waterproofing and ceilings. A testing lab and three authorities are record-only, and five suppliers (record) supply the deliveries. |
| Personas | 22 across the 9 login companies, 2 to 4 per company (the checker enforces it). Roles come from spec 01 section 3.4.2. Three role ids are marked proposed in the checker because spec 01 has no template yet: `cost_consultant_lead`, `cost_consultant_qs`, `design_engineer`. |
| Documents | 9 drawings (one superseded revision, for the QR currency story), 3 specifications and 3 other documents. The drawings are example A1 sheets marked DEMO (`apps/api/demo-files/drawings`); the other files are placeholder PDFs. |
| Submittals | 12, **one in every state** of the spec 02 section 5.3 lifecycle (draft, submitted, contractor check, returned incomplete, in review, A, B, B acknowledged, developer approval, C, D, closed). |
| RFIs | 6: open (one overdue on the critical path), answered and closed. |
| Meetings | 3 weekly meetings (two held with issued minutes, one booked), 7 actions (open, overdue and closed). |
| Inspections | 6 work inspection requests: closed, inspected with comments, inspected and failed, two booked, one submitted. |
| Material deliveries | 6 deliveries with their lines (one **late**, one quarantined, one awaiting inspection, one awaiting approval, one expected and one accepted), the delivery inspections `mir-301` to `mir-303`, and the lite site stock (U-51, `docs/design/deliveries-and-site-stock.md`), quantities only. |
| Tasks | 15 across 13 personas (the My Work widget). |
| Programme | 9 weighted work packages that add up to the project percentages, 7 milestones (one slipping), handover date. |
| Money | 6 contracts and 5 payment applications. Visibility follows L-039 (section 6.4). |
| Permits | 4 records that the main contractor keeps for the record-only authorities (L-040). |

**Rules the checker enforces** (section 8 lists the tests): the schema; the schema enums match the checker's copy of the party catalogue; unique ids; every reference resolves; only `example.com` emails; no phone field exists; no name on `deny-list.txt` anywhere (whole words, case-insensitive); no angle brackets or control characters; every R1 type present; access modes and persona counts follow the catalogue; every persona's role is allowed for its party type; the story rules (progress, states, overdue items, exactly one late delivery, exactly one slipping milestone, a cross-party blocker on the nominated subcontractor); and the L-039 money rule.

**Fictional names.** Even the authorities are fictional ("Emirate Building Control Authority"), so no real body is impersonated. The owner's examples (Emaar, Aldar, Turner) and some 150 other real UAE and international developers, contractors, consultants, suppliers, utilities and authorities, with Arabic-script forms of the largest, are on the deny-list.

### 6.3 From YAML to database rows

The loader is a module of the API's demo code, run inside the sandbox-creation transaction, as the application role, **under the new tenant's RLS context**. It adds no privilege.

1. **Parse and validate** the dataset once at process start, with the same schema (the schema file is bundled). A broken dataset fails the boot of a demo process, not a visitor's request.
2. **Resolve dates.** Every `*_day` becomes `clone_date + n days` (business-day rules are not applied, the offsets are calendar days).
3. **Mint ids.** Row ids are UUIDv5 of `(sandboxTenantId, dataset id)`, so the load is deterministic, idempotent and the same dataset id always maps to the same row within a sandbox.
4. **Insert in dependency order** through each module's repository layer (not HTTP, not raw SQL), so constraints and invariants hold:

   | Dataset group | Becomes |
   | --- | --- |
   | `project`, `work_packages`, `milestones` | project, WBS nodes with progress, milestones (spec 03) |
   | `companies` | organisation and `participant` with `party_type` (spec 01, PARTIES.md) |
   | `personas` | user, membership, role assignment from the role template, synthetic identity and `identity_tenant` row |
   | `documents` | document, `drawing_revision`, status container (spec 02) |
   | `submittals` | submittal, `submittal_review`, comment actions (spec 02) |
   | `rfis` | rfi (spec 02) |
   | `meetings`, `actions` | meeting, `minutes_version`, `action_item` (spec 03) |
   | `inspections` | WIR (spec 04) |
   | `deliveries` | MIR (delivery inspection, spec 04) and, for the late one, a `dsr_hindrance` of category `material` (spec 03). Nothing from spec 06 |
   | `tasks` | work items (spec 01 My Work) |
   | `blockers` | look-ahead constraints with status `blocked` (spec 03, see open question 2) |
   | `contracts`, `payments` | contracts with `contract_party` and `contract_role` rows, payment applications (spec 05), each carrying its `contract_id` |
   | `permits` | permit records with the issuing authority organisation and the uploader (spec 02) |

5. **Silence side effects.** The loader runs with `seed = true`: no notification, webhook or outbox event is emitted, and the audit trail gets one `demo.sandbox.seeded` entry instead of one per row.
6. **Attachments.** Placeholder files are generated once at boot (one-page PDFs marked DEMO) and stored per sandbox under the tenant's prefix through the ADR-0007 pipeline.

### 6.4 Money visibility (L-039)

Every commercial row carries a `contract_id`. The dataset's contracts have exactly two parties. For the three restricted kinds (nominated subcontract, domestic subcontract, supply order) the checker allows **no contract role holder** and refuses a developer, PMC, cost consultant, consultant or authority as a party. The main contract grants the PMC, the cost consultant and the supervision consultant their contract roles. So the demo story is checkable: sign in as the cost consultant and the Meadowlark subcontract sum is absent from every view, sign in as the main contractor project manager and it is present. The R-65 aggregate rule (no totals that include a hidden subcontract) is part of the policy service tests, not of the demo.

### 6.5 L-041 dashboard items against the dataset

| L-041 item | Where the dataset shows it | Widgets (PARTIES.md section 3) |
| --- | --- | --- |
| Drawings, specifications and documents | `documents`: 9 drawings (including superseded ARC-RCP-210 revision C and the current revision D), 3 specifications, 3 documents | W27, W21 |
| Tasks | `tasks`: 15 items across 13 personas, with overdue ones; `submittals` and `rfis` "ball in court" | W01, W02, W32 |
| Progress against plan and pending items | `work_packages` (54.5% against 60.9%), `milestones` (one slipping), `submittals` and `rfis` open items, `actions` overdue | W03, W04, W05, W06, W22 |
| Material deliveries and site inventory | `deliveries` (6), `inspections` (`mir-301` to `mir-303`), `site_stock` and `site_stock_ledger` (quantities only; priced stock stays in spec 06, R3) | W07 for the delivery inspections, W39 and W46 for deliveries and stock |
| Weekly meeting notes and actions | `meetings` (2 held with issued minutes, 1 booked), `actions` (7) | W22 |
| Inspections and meetings | `inspections` (6, booked and done, one failed), `meetings` | W07, W22 |
| Blocking issues between parties | `blockers` blk-001 (ceiling blocks CCTV), blk-002 (MEP void inspection blocks the ceiling), blk-003 and blk-004; the B-coded CCTV submittal with open actions | W35, to be added to PARTIES.md as an R1 widget (open question 2) |

### 6.6 The host organisation (L-043)

The host of a project is the developer or the consultant. In the demo it is the developer, **Cedar Plateau Developments LLC** (`host_company` in `01-project.yaml`).

- **Who owns a sandbox tenant.** The host organisation. The tenant row, the project and the host-level project role belong to it, which is the ADR-0005 model (one host tenant, other organisations as participants).
- **Which persona holds the host-level project role.** The seeded host persona `host_persona`, Sami Al-Rahmani, Project director at the host. The checker allows only `project_director` or `lead_consultant_design_manager` for it.
- **Tenant administration.** No persona holds it (the checker bars the administrator roles, decision D-11). Creating the tenant, the project, the participants and the role templates is done by the demo module's seeding service, running as the application role under the new tenant's RLS context, and never by a visitor.
- **What the checker enforces.** The PARTY rule requires the host to be a company that people log in for, whose party class is `developer` or `consultant`, and requires the host persona to belong to the host company and hold a host-level role. Tests reject a contractor, subcontractor or record-only host, a host persona from another company, and a site role for the host persona. A consultant host (for example the lead consultant with the lead design manager) is accepted.

### 6.7 Name check against real firms

I searched the web (2026-12-07) for every fictional company and for the project name, with the Dubai or UAE context. Searches are weak evidence of absence: a small or unlisted firm may not show up. A person with local knowledge should still look at the names before the demo goes public.

| Original name | Result | Action |
| --- | --- | --- |
| Quantum Ledger Cost Consultants | A real Dubai accounting and tax consultancy named Quantum Ledger exists (founded 2024) | Renamed to Brasswell Cost Consultants |
| Basalt Rock Contracting LLC | A real Dubai supplier named Basalt Rock Composite FZE exists | Renamed to Ironbark Contracting LLC |
| Dune Steel Trading | A real firm named Dune Steel Contracting LLC is listed | Renamed to Sandridge Steel Trading |
| Harbor Dune Developments LLC | Close to the real "Dune Developers" (JVC) and "Harbour Real Estate" | Renamed to Cedar Plateau Developments LLC |
| Skyline Ceilings and Partitions LLC | Close to the real Skyline Decor (fit-out) | Renamed to Meadowlark Ceilings and Partitions LLC |
| Gulfstream Electrical Supplies | Close to the real Gulfstream Infotech Security and Surveillance System LLC | Renamed to Tidewater Electrical Supplies |
| Falcon Crest Tower | Close to the real "Falcon Tower" (Business Bay), and the name of a TV series | Renamed to Larkspur Heights Tower |
| Northgate Project Controls, Desert Pearl Trust Bank, Alder and Finch Architects, Ridgeline Structural Engineers, Keystone Site Supervision, Sentinel Vision Security Systems, Palmcool Building Services, Coral Boards and Tiles Trading, Terra Check Materials Testing | No match found | Kept |
| Redsand Builders LLC (tender bidder) | A real UAE firm named Red Sand Building Materials Trading LLC exists (Madinat Zayed) | Renamed to Wrenmoor Builders LLC |
| Dunemark Construction LLC, Ironbark Contracting LLC (tender bidders) | No exact match in the UAE. Ironbark is a common Australian trade name (for example Ironbark Building, Ironbark Design & Construction), none of them in the UAE | Kept |
| The replacements (Cedar Plateau, Brasswell, Ironbark, Sandridge Steel, Meadowlark Ceilings, Tidewater Electrical, Larkspur Heights, Wrenmoor) | No match found for a UAE firm or project | Used |

The three authorities (Emirate Building Control Authority, Emirate Civil Defence Directorate, Emirate Power and Water Utility) are generic and fictional.

### 6.8 The extended dataset (L-045 to L-049)

The files `06` to `11` and `15` to `22` are the **provisional** sections: the models they show (organisation chart, staff documents, authority approvals, tender, variations, assistant evaluation, and the wave 1 records of section 6.9) are being designed or are not built, so their field names may change. Slots `12` and `13` belong to the responsibility and emergency files of wave 2, and slot `14` is reserved for the MEP-package tender of `tender.md` section 11. Each top-level key starts with `provisional_`, and the checker guards every one of them, so the demo cannot drift from the data.

| Section | Content | Checker rule |
| --- | --- | --- |
| `provisional_organisation` | 63 key positions across the 9 login companies and the record-only subcontractors for the organisation chart (every sign-in persona is one of them), and 40 worker records that never sign in (L-026) | `PROV-ORG` |
| `provisional_staff_documents` | 454 person documents and 71 company documents with the research's document codes. About 10% are expired and 15% expire within 30 days. Numbers start with `999-` and no Emirates ID layout is allowed. Staff documents are private to the employer; others see only a compliance status. One PRO case is in progress (a worker's Emirates ID, shared by the MEP contractor's project manager) | `PROV-DOCS`, `IDENT` |
| `provisional_approvals` | The Dubai trail: design approvals by the consultant (preliminary, civil defence, utility NOC, final), then the building permit, shoring, piling and two structural inspections by the contractor, stamped by both sides. Two authority inspections: a structural pre-pour inspection that passed and a civil defence fire-alarm inspection that failed with three comments, each owned by a named person | `PROV-APPROVAL` |
| `provisional_tender` | The completed main-works tender: three bidders (one rejected as non-compliant), weighted scores recomputed by the checker, the consultant's recommendation, the owner's approval and the award to the main contractor, whose price is the main contract value (L-049). Losing bidders are never companies of the project | `PROV-TENDER` |
| `provisional_variations` | Two variations on the main contract (one after a heavy-rain stoppage, with its extension-of-time claim, and one awaiting the owner's approval), their money kept in a separate list visible to the contract parties only, and two specification deviations that reach the owner (L-045) | `PROV-VARIATION` |
| `provisional_assistant` | Five sample questions with expected answers. The checker re-runs each query against the dataset and compares the records. One question, about authority inspections next week, has the honest answer "nothing is recorded" (L-048) | `PROV-ASSISTANT` |
| `provisional_programme` | The baseline programme loaded from CSV: 23 weighted activities with planned and actual dates, and the three late-activity flags the checker recomputes (L-052, U-52) | `PROV-PROGRAMME` |
| `provisional_approved_sets` | Two authority-stamped drawing sets (building permit, final design approval) with their references, and a shop drawing that cites a stamped sheet (U-67) | `PROV-APPROVED-SET`, `IDENT` |
| `provisional_handover` | 40 closeout package items, the meter inputs and the exact readiness figure, and a draft taking-over certificate (U-68) | `PROV-HANDOVER` |
| `provisional_decisions` | Two client decisions (one overdue with its blocker, one decided with a sample) and the Monday brief schedule, recipients and counts (U-73, U-70) | `PROV-DECISIONS` |
| `provisional_material_samples` | Three approved samples with placeholder photos, two samples in review that the client cannot see, and one site check by the client (U-100) | `PROV-SAMPLES` |
| `provisional_ai_hints` | Three synthetic sheets with one planted defect each, one clean sheet, and the hints the fake adapter returns (AI review hints) | `PROV-HINTS` |
| `provisional_chat` | One record thread on a submittal, one project channel, and the owner's rule on who may start a conversation (U-42, RULINGS section 8) | `PROV-CHAT` |
| `provisional_quality` | Four NCRs in every cost state and their cost rows; the open one, against the waterproofing subcontractor, is decided live by the QA/QC engineer (G-24) | `PROV-QUALITY` |
| `provisional_attendance` | Three devices, the eight-step scripted workday and the fixed random seed of the simulator (Item 36, L-053) | `PROV-ATTENDANCE` |

**Timeline.** The programme is 22 months (the research's assumption for a G+10), the project started 380 days before the clone day and handover is 290 days after it. The winning bid's programme (22 months) agrees with it, and the checker enforces that. Construction-stage approval dates follow the same timeline.

### 6.9 Wave 1 persona stories (L-052)

The owner said "the demo need to be perfect" (L-052). Each story below is clickable once its module exists, and each is backed by records in `docs/design/demo-seed/` that the checker keeps true. All dates are offsets from the clone day. No story shows money to a party that may not see it (L-039).

| Story | Persona (id) | What the visitor opens | What the visitor sees | Data |
| --- | --- | --- | --- | --- |
| Late activities (U-52) | Omar Whitfield (`u-omar`, planner) | The baseline programme and its alert list | 23 activities. Three are late: the L6 to L10 facade units finished 5 days late (missed), the L7 to L9 ceiling grid started 10 days late (at risk) and the CCTV camera installation started 4 days late (watch). The two subcontractor flags also reach the consultant and the developer, with no money | `16-provisional-programme.yaml` |
| Stamped set beside a shop drawing (U-67) | Anouk Farouk (`u-anouk`, lead consultant) | The review of SUB-LH-SD-006, curtain wall brackets | The stamped facade sheet ARC-LH-401, revision A, from the building permit (reference `999-PRM-0005`), in a second pane. The structure set of the final design approval (`999-DES-0004`) is also on file | `17-provisional-authority-set.yaml` |
| Handover readiness (U-68) | Sami Al-Rahmani (`u-sami`, developer director) | The handover meter | 70.50% with 28 blocking units (3 authority, 19 package, 6 quality) and 290 days to handover. The blocking list names who holds each unmet package item. The taking-over certificate is a draft | `18-provisional-handover.yaml` |
| Decisions that wait (U-73) | Nadia Voss (`u-nadia`, developer representative) | The decisions log | DEC-LH-0001, the door hardware finish, is 3 days overdue and holds the main contractor through blocker blk-006. DEC-LH-0002, the sanitary-ware set, is decided with the approved sample SUB-LH-SMP-0002 | `19-provisional-decisions.yaml`, `04-operations.yaml` |
| Monday brief (U-70) | Sami, Nadia, Tariq Bondarenko (`u-tariq`) and Mei-Lin Okafor (`u-mei`) | The weekly brief, Monday 07:00 Asia/Dubai | 1 open decision (1 overdue), 1 approval waiting, 3 progress alerts, 5 open blockers, the latest minutes (MOM-LH-WPM-014), 2 open deviations, 3 inspections in the next 14 days and 3 open authority comments, with no amount | `19-provisional-decisions.yaml` |
| Approved samples (U-100) | Anouk Farouk and Corin Abernathy (`u-corin`, MEP consultant); Nadia Voss as the client | The approved gallery | Three approved samples, each with photos as submitted and as approved (generated placeholders). The faucet and wall tile samples in review are not in the gallery; Anouk approves the wall tile in DS-4. Nadia's site check of the lighting sample found a mismatch that waits for assessment | `15-provisional-material-samples.yaml` |
| AI review hints | Anouk Farouk | A submittal with a planted-defect sheet | Class (a) hints labelled "AI hint" and "General engineering practice, not a code citation": a revision letter that disagrees with the revision table, a callout to a missing sheet and an undefined legend symbol. The clean sheet has none. The fake adapter runs, and class (b) is off | `20-provisional-ai-hints.yaml` |
| Record thread and channel (U-42) | Priya Castellano (`u-priya`, for the CCTV subcontractor) and Anouk Farouk | The CCTV submittal SUB-LH-MAS-016, and the channel "Weekly progress coordination" | A three-message thread with the two comments and their answer. A channel for the main contractor, the supervision engineer, the PMC and the developer. The supervision engineer started the channel, as only a consultant or the client side may start a conversation with the client | `21-provisional-chat.yaml` |
| NCR on a subcontractor (G-24) | Dina Karlsson (`u-dina`, QA/QC engineer), Ibrahim Novak (`u-ibrahim`) and Salma Reyes (`u-salma`) | The NCR register | NCR-LH-0001 (`ncr-301`), raised by Salma from the failed L9 waterproofing inspection against the waterproofing subcontractor, is pending a cost decision. Dina records it and Ibrahim closes it. Three more NCRs show a closed estimate (`has_cost`), a closed no-back-charge decision and no contract. Only the contract parties read the cost rows | `22-provisional-quality.yaml` |
| Site attendance (Item 36) | Faris Delacroix (`u-faris`, standing in for the security supervisor), Nadia Voss, Moussa Ferreira (`u-moussa`, timekeeper, review queue) | The live on-site list, the headcounts and one subcontractor's workers | The simulator loops every 20 minutes over the 40 workers: a velocity flag, a turnstile replay, six skewed kiosk events in the review queue and a revoked kiosk. The developer sees headcounts only (10, 6 and 24 for the other eight employers). The main contractor narrows the list to one record-only subcontractor | `11-provisional-attendance.yaml` |

**Deviations from the designs, kept on purpose.** The handover seed does not follow the counts of Example 1 of the handover design, which is a project close to handover. The seed has 20 accepted, 1 waived, 4 in review, 2 returned, 1 reopened and 12 drafts, which is what a tower about half built can hold. The samples design names the lead consultant as reviewer of all samples, while the routing rule of design 02 section 2.13.3 sends MEP items to the MEP consultant, so the plumbing and lighting samples are reviewed by the MEP consultant. The handover design names `fm_operator` as a record-only recipient, and the seed has no such company, so no recipient is seeded.

## 7. Threat analysis

Ratings follow threat-model section 0.2 (likelihood and impact of the unmitigated threat). IDs `DP-xx` are local to this document. The leader may fold them into `docs/security/threat-model.md`.

| ID | Threat | L / I | Controls | Tests |
| --- | --- | --- | --- | --- |
| DP-01 | **The demo entry is switched on in production** by a copied environment, a wrong profile or a bad deploy. | M / Critical | Six layers (section 3). No real tenant is reachable even if some fail: the registry does not exist in a production database. | T-1 to T-8 |
| DP-02 | **Persona sign-in reaches a real tenant** (an id swapped in the request). | L / Critical | The tenant id comes only from the registry, matched by the visitor token hash. The persona id must belong to that sandbox's seed. No tenant id is ever accepted from the request. | T-14 |
| DP-03 | **One visitor sees another's sandbox or data** (enumeration, guessing, a shared tenant). | M / High | Random 128-bit sandbox ids, ownership by cookie, `404` on mismatch, no list endpoint. One tenant per sandbox, so RLS isolates. One synthetic identity per persona and sandbox, so the picker lists nothing else. | T-13, T-15, T-16 |
| DP-04 | **Resource exhaustion**: sandbox flood, storage fill, expensive clones. | H / M | Per-IP and per-cookie limits, a global cap with `Retry-After`, per-sandbox row and attachment quotas, 24-hour expiry and purge, a weekly branch reset. A Cloudflare Turnstile bot check on sandbox creation (required before the URL is public, section 4), and 30 slots reserved for invite links. | T-17 to T-20 |
| DP-05 | **Stored or reflected injection through the typed name** (XSS, HTML in PDFs, SQL, header injection). | H / M | Normalise and whitelist characters, store as data, escape on render and export, parameterised SQL, CSP from the shell. | T-10, T-11 |
| DP-06 | **The typed text leaks into logs, traces or the audit log**, including secrets a visitor pastes by mistake. | M / M | Logs and audit carry `nameHash` and `nameLen` only. The logger redaction list covers the field. | T-12 |
| DP-07 | **The demo is used as free hosting, storage or a phishing or sharing page.** | M / M | Upload allow-list and size caps, the ADR-0007 scan, portal links, share links, API keys and webhooks disabled in the demo profile, 24-hour life, the permanent banner. | T-21 |
| DP-08 | **Demo email reaches real people.** | M / High | The demo profile pins the mail transport to the sandbox SMTP (the validator refuses any other host class) and allows only `example.com` recipients. The dataset check refuses other domains. | T-22 |
| DP-09 | **A visitor enters real personal or confidential data.** | M / M | Banner, an upload warning, 24-hour deletion, weekly reset, no secondary use (GOV follow-up). | T-9 |
| DP-10 | **A demo persona escalates** (admin actions, step-up, switching tenant). | L / High | No administrator personas (checker), `acr = demo` never satisfies step-up, one tenant per identity, the policy service applies as usual. | T-23, T-24 |
| DP-11 | **Session fixation or CSRF on the demo routes.** | L / M | Fresh session id on every persona sign-in, the old one destroyed (ADR-0011 D2). CSRF header on every POST and DELETE (D4). `SameSite=Lax` cookies with the `__Host-` prefix. | T-25 |
| DP-12 | **Purge fails and data lingers.** | M / L | Idempotent job, an alert at 2 hours overdue, the weekly reset. | T-19 |
| DP-13 | **The dataset drifts** (a real name, a real email or a broken reference gets in). | M / M | `check_demo_seed.py` in CI with the deny-list. | the checker's own tests |
| DP-14 | **An attacker rotates IPs to bypass the per-IP limit.** | M / M | The global cap and the Turnstile check still hold, and 30 reserved slots keep owner-led demos working. Clearing cookies resets only the per-cookie limit. The trusted-hop setting is tested (T-27). | T-18, T-27, T-28 |

## 8. Tests

### 8.1 Dataset checker (delivered in this PR)

`python3 -m unittest discover -s scripts/tests -p 'test_check_demo_seed.py' -v` runs 88 tests. For each rule (SCHEMA, SYNC, UNIQUE, REF, EMAIL, DENY, TEXT, PARTY, STORY, MONEY) there is a test that the shipped dataset passes and tests that bad fixtures (the dataset plus one defect) are rejected by that rule. Further tests cover the YAML reader (compared with PyYAML when installed) and the schema validator, including that an unsupported schema keyword is an error rather than silently ignored. I also weakened three rules by hand (the deny-list match, the email domain test, the money rule) and confirmed that tests failed each time.

**Deny-list evasions.** The leader's review of this PR showed that a plain matcher is beaten by typography. The matcher now folds every string and every deny entry before comparing (`fold` in the checker): NFKD, combining marks and control or format characters dropped, case-folded, Cyrillic and Greek look-alikes mapped to Latin. A line matches inside a word and across spaces and punctuation, except lines marked `word:` (short names that are also ordinary words or surnames, such as Mace, Turner, Foster and Jacobs), which match whole words only. The TEXT rule refuses every control and format character (zero-width, bidirectional) outright. Each evasion has its own test: zero-width space and the other invisible characters, Cyrillic and Greek homoglyphs, fullwidth and compatibility letters, run-together words (`EmaarProperties`), spacing and punctuation inside a name, accents and combining marks, and Arabic-script names with vowel marks. **Known limit:** digit-for-letter substitution (`Em4ar`) is not folded, because folding digits would corrupt honest text. Every change to the dataset is reviewed by a person, and the dataset is small. Company names must also be unique after folding.

### 8.2 Specified for the API and web slices (to be written with the code)

The numbering is referenced from the threat table. "Profile matrix" means running the same test under `local`, `demo` and `production`.

| Id | Test | Proves |
| --- | --- | --- |
| T-1 | Config unit test, profile matrix of the table in section 3: only `demo` with the flag on enables the entry. | L1 |
| T-2 | **Production refuses a set flag**: `DEPLOYMENT_PROFILE=production` with `DEMO_PERSONA_ENTRY` set to `true`, `false`, empty and `0` exits non-zero before listening, and the error names the variable and never prints a secret. | Accidental enabling |
| T-3 | `local` with the flag set refuses to start. An invalid or missing `DEPLOYMENT_PROFILE` refuses to start. | L1 |
| T-4 | **Routes are refused outside demo**: boot the real app in `local` and `production`, and for every demo route and every method assert `404` with the body of an unknown path. | L2, L3 |
| T-5 | **Route table snapshot**: the list of registered routes in `production` and `local` contains no path under `/api/demo`. A new demo route fails this test until it is reviewed. | L2 |
| T-6 | **Session layer**: `createDemoSession()` throws outside `demo`. A session record with `authMethod: demo_persona` is rejected by the guard in `local` and `production` even when it is valid in the store. | L4 |
| T-7 | **Database marker**: `production` against a database marked `demo` fails to boot, `demo` against an unmarked or `production`-marked database fails to boot, and `to_regclass('demo_sandbox')` must be null in `production`. | L5 |
| T-8 | Helm and CI: the chart's values schema rejects the flag, and the CI check fails when a fixture manifest outside the demo blueprint contains it. | L6 |
| T-9 | Web: the demo chunk is requested only when `/api/demo/config` returns `enabled: true`, the banner is present on every route and cannot be dismissed, and with `enabled: false` the app behaves as normal. | Front end grants nothing |
| T-10 | Name validation table: control characters, bidi overrides, angle brackets, 2 and 61 characters, and a valid Arabic name. | Section 5.4 |
| T-11 | Rendering and export: the name `"><img src=x onerror=alert(1)>` is refused, and a name made only of allowed punctuation renders as text in the picker, the banner, a generated PDF and a file name. | DP-05 |
| T-12 | **The raw name never reaches logs**: capture logger, tracer and audit output during create and resume, and assert the typed text is absent while `nameHash` and `nameLen` are present. | DP-06 |
| T-13 | **Visitor isolation, integration (Testcontainers)**: two visitors create sandboxes. Visitor B, with B's cookie, requests A's `directory`, persona sign-in and `DELETE`: each is `404`. Then sign in as a persona in B and request every project route with A's ids: `404`, and A's rows never appear in any list, search or export. | DP-03 |
| T-14 | Persona sign-in with a persona id from another sandbox, a missing cookie, a tampered cookie and an expired sandbox is refused (`404` or `410`). The `tenant_id` in the created session always equals the registry's. | DP-02 |
| T-15 | A signed-in persona's `GET /api/auth/tenants` returns exactly one tenant and one project, and `POST /api/auth/tenant` to any other tenant id is `403 TENANT_NOT_ALLOWED`. | DP-03, DP-10 |
| T-16 | RLS fitness: the sandbox tenants appear in the existing "one tenant cannot read another's rows" suite as additional tenants. | DP-03 |
| T-17 | Rate limits: the sixth creation from one IP in an hour is `429`, the third live sandbox for one cookie is refused, and the sign-in limit holds. | DP-04 |
| T-18 | Capacity: with the global cap at 3 in a test configuration, the fourth creation is `503` with `Retry-After`, and rotating the forwarded IP does not bypass it. | DP-04, DP-14 |
| T-19 | **Expiry and purge** with a fake clock: at 24 hours the sandbox answers `410` and its sessions are revoked, the purge job removes every row and file of the tenant (assert row counts in every tenant table are zero, and that other tenants are untouched), a purge interrupted halfway completes on the next run, and the overdue alert fires. | Lifecycle, DP-12 |
| T-20 | Quotas: the 5,001st added row and a 2 MB plus 1 byte file are refused. | DP-04 |
| T-21 | In the demo profile, portal links, API keys, webhooks and share links answer as disabled. | DP-07 |
| T-22 | In the demo profile a message to a non-`example.com` recipient is dropped and logged, and a message to a sandbox recipient lands in the sandbox mailbox. The mail config validator refuses a non-sandbox SMTP host. | DP-08 |
| T-23 | No persona holds an administrator permission: for every persona of the seed, the effective permission set contains none of `tenant:admin`, `user:admin`, `role:assign` on tenant scope and the other admin strings. Step-up on any route answers `STEP_UP_REQUIRED` and cannot be satisfied. | DP-10 |
| T-24 | **L-039 end to end**: sign in as each of cost consultant, PMC, lead consultant and developer, request every dashboard, export, search and audit view, and assert the Meadowlark subcontract sum and its payment applications are absent. Sign in as the main contractor project manager and assert they are present. | MONEY rule in the running system |
| T-25 | Persona sign-in rotates the session id and destroys the previous session, and a POST without the CSRF header is rejected. | DP-11 |
| T-26 | **Seed load**: loading the dataset into an empty sandbox tenant yields the expected row counts per table, is idempotent (loading twice changes nothing), emits no outbox event or notification, and every persona can sign in and open its default dashboard with no widget erroring. | Section 6.3 |
| T-27 | **Client address**: with `TRUST_PROXY_HOPS=1`, a request carrying a forged leftmost `X-Forwarded-For` entry is limited by the address the proxy appended, not the forged one. Run against the real Render proxy at demo set-up to confirm the hop count. | DP-04, DP-14 |
| T-28 | **Turnstile and invite capacity**: with the bot check on, a missing or invalid token is refused before any sandbox work. With the unreserved slots full, a request with a valid invite code still succeeds, one with an invalid code gets `503`, and the invite code is never logged. | DP-04 |

Mutation checks for the code slice (as in the review recipe): remove the L2 factory condition, remove the L3 guard, remove the L4 assertion and remove the L5 marker check one at a time, and confirm that T-4, T-5, T-6 and T-7 each fail for the layer removed.

## 9. Decisions and alternatives

| Id | Decision | Alternatives rejected | Why |
| --- | --- | --- | --- |
| D-1 | A sandbox is its own **tenant**. | (a) One shared demo tenant with a `sandbox_id` column. (b) One project per visitor inside a shared tenant. | (a) and (b) need a second isolation mechanism that RLS does not cover, tenant-level lists and counters would leak between visitors, and purge would be row filters instead of a tenant delete. |
| D-2 | The typed name is **a label**. Every visit gets its own clone, known name or not. | A shared read-only showcase for the known name. | A shared project cannot be writable, and a read-only one cannot show approvals and submissions, which is the point of the demo. |
| D-3 | The flag is valid in `demo` only. `local` refuses it. | Allow it in `local` too. | A second profile that can serve the entry doubles the cases to test and invites the "works on my machine" copy into production. |
| D-4 | Production **refuses the flag's presence**, any value. | Refuse only when true. | `false` copied from a demo file is evidence of a mixed-up configuration. |
| D-5 | Fixed 24-hour life, no extension. | Idle-based expiry, or a "keep my sandbox" option. | Predictable cost and cleanup, and nothing to abuse. A sales call longer than a day starts a new sandbox. |
| D-6 | Clone synchronously in one transaction. A pre-warmed pool only if the measured 95th percentile exceeds 3 seconds. | Build a pool first. | Avoids unneeded machinery. The pool is a pure optimisation behind the same API. |
| D-7 | Registry as narrow `SECURITY DEFINER` functions in a demo-only migration set. | A normal table readable by `pm_app`. | ADR-0005 allows no cross-tenant reads, and keeping it out of the production schema is itself guard L5. |
| D-8 | Routes under `/api/demo`, session creation through the ADR-0011 session service. | Add a demo branch to `/api/auth`. | Keeps demo code out of the security-critical module and makes L2 trivial to test. |
| D-9 | The dataset is YAML with a JSON Schema, checked by a stdlib reader (PyYAML is not in CI). | JSON files, or PyYAML as a new dependency. | YAML allows comments in a story-heavy file. The reader refuses anything outside the subset, and a test compares it with PyYAML when available. No dependency is added. |
| D-10 | No phone numbers in the dataset at all. | Reserved-looking numbers. | I know of no reserved UAE number range, so the schema has no phone field and cannot hold one. |
| D-11 | Persona roles exclude tenant administrator and read-only auditor. | Include an "admin" persona for completeness. | An administrator would need step-up (ADR-0011 D5), which the demo cannot satisfy, and it would widen the abuse surface for no sales value. |
| D-12 | Authorities, the testing lab and suppliers are **record-only** companies with no personas. | Give them demo logins. | L-040 and PARTIES.md make authorities record-only. The labs log in from R2. Suppliers never log in (L-061). The demo shows the rule instead of hiding it. |
| D-13 | The host of a sandbox is the developer organisation, and the host persona holds the host-level project role (L-043). Nobody holds tenant administration. | The contractor as host (the usual R1 case in ADR-0005). An administrator persona. | The owner's L-043 says the host is the consultant or the project owner. A contractor host would make the demo contradict it. Administrators need step-up, which the demo cannot satisfy. |
| D-14 | Turnstile is required before the URL is public, and 30 of 150 slots are reserved for invite links. | Rate limits alone. | Cookies reset and addresses rotate, so limits alone cannot stop a bot fleet filling every slot. |
| D-15 | Audit rows of expired sandboxes stay until the weekly reset (accepted risk AR-1). | A purge path in the audit log for demo tenants. | It keeps the append-only rule unconditional. The rows are identifiers and hashes of synthetic data. |

## 10. Open questions and unverified facts

1. **Deliveries and lite site stock are R1 (U-51, owner sign-off L-052).** The delivery log and quantity-only stock are seeded (`docs/design/deliveries-and-site-stock.md` §9.1). Purchase orders, shipments, GRN and valued stock stay in spec 06, R3.
2. **Cross-party blockers are an R1 widget (leader ruling).** L-041 names them on role dashboards. The nearest R1 data is the manually maintained look-ahead constraint list (spec 03 R-23, status `blocked`), which `blockers` maps to. PARTIES.md has no widget for it yet, so the leader adds one (proposed id W35 "Cross-party blockers", permission `constraint:view`, release R1) and a `blocking_participant_id` on `constraint`.
3. **Audit log versus purge: accepted (AR-1).** Section 5.2 keeps the audit rows of expired sandboxes until the weekly reset. The leader's review accepted it. It is recorded here so it is not rediscovered as a bug.
4. **Turnstile needs a Cloudflare account.** It is now a required mitigation (section 4), so the Cloudflare account in HANDOVER owner action 4 is needed before the demo URL is public, not only for object storage.
5. **`DEPLOYMENT_PROFILE` values.** ADR-0012 (PR #52, `claude/dazzling-planck-ckn29p`) lists `demo` and `production` for the setting. This design and the leader's instruction use `local`, `demo` and `production`. Add `local` to ADR-0012, and rename the new flag if its conventions differ.
6. **Dubai and Abu Dhabi facts in the story are generic** (a Dubai district, a "civil defence" body, a utility NOC). I used no authority's real procedure and cite no regulation. Nothing here claims regulatory accuracy.
7. **Role ids.** Three persona roles (`cost_consultant_lead`, `cost_consultant_qs`, `design_engineer`) are not in spec 01 section 3.4.2. They are marked proposed in the checker and need templates in spec 01 for the PMC, cost consultant and design-consultant parties.
8. **PR #62 is open.** The party catalogue copied into the checker follows `docs/product/PARTIES.md` as of the branch `claude/p1-party-model` on 2026-12-07. If that PR changes type ids, release marks or modes before merging, the SYNC rule and the two tables in the checker must be updated together.

## 11. Follow-ups for the leader

1. `python3 scripts/check_demo_seed.py` is now a line of `make governance` (done in this PR, at the leader's request), so the `governance` CI job runs it. The unit tests already run under `python3 -m unittest discover -s scripts/tests`.
2. Record decisions D-1 to D-15 in ADR-0012 or an amendment, add the six layers to the deployment-profile section, and add `DP-01` to `DP-14` to the threat model.
3. Add the three new problem codes (section 4) to the contracts package when the demo module is briefed.
4. Brief the demo API slice (module, registry migrations, loader) and the demo web slice (the four screens, the banner) from sections 3 to 6 and 8, after the API core lands.
5. Open questions 1 and 2 are ruled (section 10): add the R1 widget W35 to PARTIES.md. Open question 3 is accepted (AR-1).
6. The production-manifest check (layer L6: CI fails when `DEMO_PERSONA_ENTRY` appears in any manifest outside the demo blueprint) belongs to the leader's CI follow-up. It is named here and in the PR, and not built in this PR.
7. After PR #62 lands, the leader tells this branch's owner, and the persona roles marked proposed (`cost_consultant_lead`, `cost_consultant_qs`, `design_engineer`) and the party catalogue copy in `scripts/check_demo_seed.py` (`PARTY_CATALOGUE`, `ROLE_TYPES`, the two schema enums) are re-synced with the merged `docs/product/PARTIES.md` and spec 01. The SYNC rule fails until both sides agree.
