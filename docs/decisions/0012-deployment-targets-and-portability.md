# 0012. Deploy to any UAE-capable provider through a portability contract

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session. The owner set the direction in the words quoted in Context.

## Context

[ADR-0009](0009-hosting-and-deployment.md) chose AWS `me-central-1` as the one production target. On 2026-12-07 the owner changed the direction. Their exact words:

- "it could be a governmental client such as RTA, DEWA,,,ETC."
- "why only aws? there are many options in UAE for hosting."
- "we will use render and neon for demos. once a client signs, then they will have the hosting."

Three facts follow.

1. **The client chooses the host.** A government or semi-government client will usually require its own approved provider, a local sovereign cloud or its own data centre. We cannot sell one fixed cloud.
2. **AWS has one UAE region.** It cannot give a client in-country disaster recovery. Azure and Oracle each list two UAE regions, and local providers run their own sites. See [the provider matrix](../research/hosting-provider-matrix.md), accessed 2026-12-07.
3. **Demos need no UAE residency.** A demo holds synthetic data only. It should be cheap and quick to start.

ADR-0005 and spec 01 still require all customer data, backups, logs and keys to stay in the UAE (L-020). That rule applies to every client deployment. It does not apply to the demo, because the demo never holds customer data.

The threat model's hosting note (`docs/security/threat-model.md` section 6) already says D-07, D-08 and D-09 name "the client deployment's KMS and WORM object store", not a specific cloud. ADR-0011 (draft) needs web and API on one origin. This ADR keeps that rule on every target.

Claims we could not confirm from an official source are marked **UNVERIFIED**, here and in the matrix.

## Decision

**The platform runs on any provider that meets a fixed portability contract. We define three deployment profiles: demo, client production and reference.** No code path may depend on one cloud's proprietary API. Provider-specific code lives only in adapters behind the ports in the contract.

### The three profiles

| Profile | Where | Data | Region | Purpose |
| --- | --- | --- | --- | --- |
| **demo** | Render (containers) plus Neon (PostgreSQL) | **Synthetic data only.** Never client data, never personal data | Not UAE-resident. Nearest listed regions are Frankfurt for both (see Demo profile) | Sales demos and owner reviews before a client signs |
| **client production** | One dedicated deployment per signed client, on the provider the client chooses: a cloud region, a local sovereign cloud or the client's own data centre | The client's real data | **In the UAE.** Backups, logs, keys and DR copies stay in the UAE (ADR-0005) | Production, and the client's own staging |
| **reference** | AWS `me-central-1`, as designed in ADR-0009 | Synthetic data for our own staging. Real data only if a client picks AWS | UAE | One fully worked and tested target. The other targets copy its shape |

A tenant never moves between profiles. Moving a demo tenant into production is a re-import from files, not a database copy, so no demo row can ever reach a client deployment.

### The portability contract

The code depends only on the capabilities below. Each has one interface in code, and the adapters differ per target.

| Capability | Interface the code uses | Adapters per target |
| --- | --- | --- |
| Containers | OCI images, one set for all targets, built once in CI and tagged with the git SHA | Render: Docker services. AWS: ECS Fargate (ADR-0009). Kubernetes and OpenShift: the Helm chart. Plain VMs: Docker or Podman with Compose |
| Relational database | PostgreSQL 16 or later with row-level security. The app role (`pm_app`) is **not** the table owner and has **no** `BYPASSRLS`. A separate migrator role owns the tables. The tenant is bound per transaction with `set_config(..., true)`, so it is safe behind a transaction-mode pooler (`apps/api/src/platform/database/tenant-transaction.ts`) | Neon (demo). AWS RDS. Azure Database for PostgreSQL. OCI Database with PostgreSQL. A self-run PostgreSQL on VMs or in a client data centre |
| Object storage | An S3-compatible object API. Storage keys follow ADR-0007 and D-16 (no cross-tenant dedup) | AWS S3. OCI Object Storage (S3 compatibility API). Azure Blob through an S3-compatible gateway, or a native adapter if a client needs it. MinIO or Ceph on-premises. UAE provider S3 services where offered |
| Write-once storage (WORM) | The same S3 API with **object lock** or an equivalent retention lock, used only for D-09 daily audit anchors and published documents. Deployment refuses to start in production if the lock check fails | S3 Object Lock. OCI retention rules. Azure immutable blob storage. MinIO object lock on-premises. **UNVERIFIED** per provider in the UAE, see the matrix |
| Identity provider | OpenID Connect. Keycloak is bundled and is the default. A client may federate its own IdP (ADR-0011 treats Keycloak as the issuer; federation is a Keycloak identity-provider setting) | Keycloak container on every target. Client IdP such as Entra ID or an LDAP-backed directory through Keycloak |
| Queue and cache | A Redis-protocol store (Valkey) for BullMQ, run with `noeviction` and persistence in production | Render Key Value (demo). ElastiCache for Valkey. Azure managed Redis. Valkey or Redis container or Helm release on-premises |
| Email | SMTP, authenticated, TLS | A mail sandbox (demo). SES or another provider's SMTP. The client's own mail relay |
| Key management | A **key-management port** (`wrap`, `unwrap`, `sign`, `rotate`). D-07 envelope encryption wraps per-tenant data keys under **one master key per environment**. D-08: managed KMS, no HSM for the pilot | AWS KMS. Azure Key Vault. OCI Vault. HashiCorp Vault or OpenBao for on-premises. An environment variable key, **demo only** and refused in production |
| Configuration | 12-factor: every setting is an environment variable, validated at start. Production refuses development defaults (`ST-20`) | Render environment groups. Kubernetes `Secret` and `ConfigMap`. Provider secret stores injecting variables. Never in the repo or the image |
| Edge and routing | **Same origin.** One reverse proxy or load balancer serves the web app and sends `/api/*` to the API. This is required by ADR-0011 | Render: a proxy web service in front of a private API service (**to confirm at demo set-up**). AWS ALB. Kubernetes Ingress or OpenShift Route. nginx or an F5-style appliance on-premises |
| Observability | OpenTelemetry (OTLP) out, structured JSON logs. No exporter to a vendor outside the UAE in production | Collector sidecar to the target's log and metric store. Prometheus and Grafana or an equivalent on-premises |

Status, 2026-12-23: the lock check at start is not built. It is built with P-INSTALL (ADR-0007, status of Amendment 1).

A new target is accepted when a **conformance run** passes: the smoke test (`/healthz`, `/readyz`, an RLS isolation check that proves `pm_app` cannot read another tenant), the WORM check, a KMS wrap and unwrap round trip, and a restore drill. The conformance run is a follow-up (below). The contract table is the checklist until it exists.

### Packaging

- **One set of OCI images** for API, worker, web (static files behind nginx) and the migration job. Build once, tag with the git SHA, promote the same image through environments (ADR-0009 pipeline order). Pin base images by digest.
- **A Helm chart** for Kubernetes and OpenShift, which are common in government data centres. It must run under OpenShift's default restricted security context: non-root user, no fixed user id, a read-only root file system and no privileged ports.
- **OpenTofu modules per cloud, only when a client needs one.** AWS is first and is already designed in ADR-0009. Azure and OCI modules are written when a client picks them. A client with its own IaC may use the Helm chart alone.
- **Docker Compose** stays the local development and the smallest on-premises option.

### Network rule

When `TRUST_PROXY_HOPS` is 1 or more, the API trusts `X-Forwarded-*` headers from its proxy. Therefore **only the reverse proxy or load balancer may reach the API. Clients must never connect to it directly.** This holds on every target:

- Render: the API is a private service. Only the proxy service has a public address.
- Kubernetes and OpenShift: a `NetworkPolicy` allows ingress to the API only from the ingress controller and the worker. The Helm chart ships it.
- VMs and AWS: a security group or firewall rule allows the API port only from the proxy.

A direct client could forge `X-Forwarded-For` and spoof its address, which defeats rate limiting and audit logs. The conformance run checks that a direct connection to the API fails from outside the proxy.

### Demo profile (Render plus Neon)

- **Data rule.** Synthetic data only. Seed scripts generate it. No client file, name, Emirates ID, passport number, wage or real photograph enters a demo. A person who shows a demo must never type client data into it.
- **Banner.** The web app shows a permanent, non-dismissible "Demo: synthetic data only" banner when `DEPLOYMENT_PROFILE=demo`. Production refuses to start with that value (`ST-20` pattern).
- **Region.** Neither Render nor Neon lists a UAE or Middle East region. Render lists Oregon, Ohio, Virginia, Frankfurt and Singapore (<https://render.com/docs/regions>, accessed 2026-12-07). Neon on AWS lists `aws-eu-central-1` (Frankfurt), `aws-eu-west-2` (London), `aws-ap-southeast-1` (Singapore) and US, Sydney and Sao Paulo regions (<https://neon.com/docs/introduction/regions>, accessed 2026-12-07). **Choose Frankfurt on both, so the app and database sit in the same region.** A region cannot be changed after a Neon project exists. Latency from the UAE to Frankfurt is **UNVERIFIED**: measure it before a client demo.
- **Neon connection rule.**
  - The **app uses the pooled connection** (hostname ending `-pooler`). Neon runs PgBouncer in transaction mode and lists `SET`, `LISTEN/NOTIFY`, session advisory locks and temporary tables as unsupported on pooled connections. The docs recommend `SET LOCAL` inside a transaction ([connection pooling](https://neon.com/docs/connect/connection-pooling), accessed 2026-12-07). Our `withTenant` uses `set_config('app.tenant_id', ..., true)` inside a transaction, which is the function form of `SET LOCAL`. The Neon page does not name `set_config` directly, so **a demo smoke test must prove tenant isolation through the pooler** before the first demo.
  - **Migrations use the direct connection.** Neon says to use a direct connection for schema migrations, `pg_dump`, `LISTEN/NOTIFY` and session-level advisory locks, and for `CREATE INDEX CONCURRENTLY`.
  - **Keycloak uses the direct connection.** The Keycloak documentation is not checked here for pooler safety, and Neon says session state needs a direct connection. Move Keycloak to the pooler only if Neon's or Keycloak's documents confirm it is safe. This rule follows the leader's instruction.
- **Roles on Neon.** Neon says roles created in its console or API are members of `neon_superuser`, which has `BYPASSRLS` in projects created after 2023-08-15. Roles created with SQL `CREATE ROLE` are not members ([roles](https://neon.com/docs/manage/roles), accessed 2026-12-07). **Create `pm_app` and `pm_migrator` with SQL `CREATE ROLE`, never in the console or API**, and verify `rolbypassrls` is false for `pm_app` in the smoke test. Whether the page's wording holds for every project is **UNVERIFIED**: the smoke test is the proof.
- **Extensions.** `apps/api/drizzle/0000_init.sql` creates no extension. It uses `gen_random_uuid()`, which is part of PostgreSQL core from version 13. Neon lists PostgreSQL 14 to 19 and supports `pgcrypto`, `citext`, `pg_trgm` and `btree_gist` if a later migration needs them ([extensions](https://neon.com/docs/extensions/pg-extensions), accessed 2026-12-07). Any new extension needs a line in the PR saying whether every target supports it.
- **Other components in the demo.** Keycloak, Gotenberg, the API and the worker run as Render Docker services. Valkey runs as Render Key Value, or a container if its version is unsuitable (**UNVERIFIED** version). Object storage is an open question below. Email goes to a mail sandbox, so a demo can never email a real person. The demo KMS adapter is an environment key.
- **Cost and limits.** No prices are stated here. Free and starter plan limits, such as sleeping services, change often: read the pricing pages when the demo is built.
- **Shutdown.** A demo environment is rebuilt from seed data on request and destroyed when no longer needed. It holds nothing worth keeping.

### Client production profile

Each signed client gets one **dedicated deployment**: its own database, object store, keys and IdP realm or instance. This is the dedicated-tenant model of ADR-0005, now the normal case, not the Phase 11 exception. Multi-tenant SaaS (L-020) still describes the code: one deployment may serve several tenants of the same client or of a client who accepts a shared service later. The contract is the same either way.

Provider choice belongs to the client. Our job is to say what each choice costs the client, using the matrix, and to run the conformance run on it.

### Disaster recovery (government clients)

- **DR may need to stay in the UAE.** ADR-0009's L1 accepted one region for the pilot, because AWS has one UAE region and a cross-region copy leaves the country. That is a pilot decision for a private client. **It does not hold for a government client.**
- **Prefer a provider with two UAE regions or sites** when a client requires in-country DR. Per the matrix, Azure lists UAE North and UAE Central, and Oracle lists UAE East and UAE Central. Alibaba Cloud lists one UAE region, Dubai, with 2 zones. Local providers run their own sites. Whether a given local provider has two separate sites, and whether they are far enough apart, is **UNVERIFIED**: ask the provider.
- **Targets stay as in spec 01:** RPO 15 minutes or less, RTO 4 hours or less, a restore drill every quarter. The restore drill must run on the client's real target.
- **This is the honest answer to "why only AWS?"** AWS cannot offer in-country DR, and some clients cannot accept a single region.

### Government clients

- A government or semi-government client will bring its own hosting rules. Dubai's DESC publishes a Cloud Service Provider Security Standard and an Information Security Regulation ([DESC](https://www.desc.gov.ae/), accessed 2026-12-07). DESC lists certified cloud service providers on a page the site calls "Certified Providers". The 25 names on that page, read 2026-12-07, are mainly consultancies and security firms. It does not list AWS, Azure or Oracle by name. **How that list relates to hyperscaler certificates is UNVERIFIED.** The matrix keeps the provider-published claims separately.
- Abu Dhabi and federal rules are **UNVERIFIED** here. A parallel document, `docs/security/government-compliance.md`, covers the compliance side. This ADR covers only what the hosting must provide: UAE-only data, in-country DR on request, a certified provider where the client requires it, the client's own IdP and the client's own key custody.
- **Key custody.** A government client may require keys it controls. The key-management port lets it use its own HSM or Vault. A dedicated HSM tier is a per-client option, not the default (D-08).
- **Support access.** Our staff get no standing access to a client deployment. Break-glass access is time-limited, approved by the client and logged. The detail is a follow-up.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Keep AWS only (ADR-0009 as written) | One target to test. Fully designed | Contradicts the owner. One UAE region, so no in-country DR. Clients that require another provider cannot buy | The owner asked for client-chosen hosting |
| Render plus Neon for production too | Cheapest and fastest | No UAE region, so it breaks residency (ADR-0005, L-020) and the PDPL design | Fine for synthetic demos, not for client data |
| Portable contract with three profiles (chosen) | Any UAE provider can host. Demos are cheap. AWS stays proven | We must keep every adapter honest and test each target | Chosen |
| Run on Kubernetes everywhere | One runtime | Heavy for a small client or a demo. Not every provider offers it | Kubernetes is one packaging option, not the only one |
| Use one provider's managed services and port later | Fast start | Lock-in grows with every feature, and the port costs more later | The contract stops lock-in before it starts |

## Consequences

- **Positive:**
  - A client can use its own provider, sovereign cloud or data centre.
  - Government clients can get in-country DR.
  - Demos start on cheap platforms and carry no client risk.
  - AWS stays as a proven reference.
- **Negative:**
  - We carry several adapters (key management, object storage, email, ingress) and a conformance run for each target.
  - Each client deployment is operated separately, which costs operations time. Automation and the Helm chart reduce it.
  - Provider features differ. Object lock, PostgreSQL versions and Valkey support may be missing on a target. The conformance run finds this early, and a target that fails it is not offered.
  - The demo and production differ in region, KMS and email, so a demo cannot prove production performance.
  - ADR-0009's cost estimates assume AWS and do not hold for other targets.
- **Follow-ups:**
  1. Add a `DEPLOYMENT_PROFILE` setting (`demo`, `production`) with start-up checks: production refuses the environment-key KMS adapter and requires a working WORM check. Add the demo banner to `apps/web`.
  2. Define the key-management port and its adapters (AWS KMS first, then Vault or OpenBao, then Azure and OCI on demand). Update the crypto module plan for D-07 and D-08.
  3. Define the object-storage and WORM port, with the D-09 anchor writer behind it.
  4. Write the Helm chart (restricted security context, `NetworkPolicy`, same-origin ingress) and the Compose reference.
  5. Write the conformance run and add it to the staging pipeline.
  6. Build the demo environment on Render plus Neon, with a seed script and the pooled-connection isolation smoke test.
  7. Keep ADR-0009 as the AWS reference. Its single-region decision (L1) applies to AWS only.
  8. Reword the threat-model items that still name AWS (listed in the PR description).
  9. The leader updates the roadmap so Phase 2's "deploys to staging" means the demo environment first, then the reference AWS staging.
  10. Event transport stays a future ADR-0013.
- **Revisit when:** a signed client names a provider we have not run the conformance run on. The first client on a non-AWS target proves or breaks this contract. Revisit also if Render or Neon add a UAE region, or if a client needs a demo that holds its own data.

## Open questions for the leader

1. **Demo object storage.** Render has no S3-compatible store. Options: a MinIO container on a Render disk, or an S3-compatible bucket from another provider, using synthetic files only. Which?
2. **Demo email.** Mailpit-style sandbox, or a real SMTP relay limited to an owner-controlled test address?
3. **Per-client operations.** Do we operate each client deployment, or does the client's IT team? This decides the support-access follow-up.
4. **Tenancy per deployment.** Is one deployment per client always single-tenant, or may it hold several tenants (for example a developer's consultants and contractors)? ADR-0005 allows both.

## Amendments

### Amendment 1: every client has its own installation (2026-12-21)

- **Context:** L-055 briefly moved production to one shared deployment. In L-059 the owner withdrew that: every client gets its own copy of the product, because a shared server carries more risk.
- **Decision:** the client production profile above is the only production model. It holds for every client, not only for government clients. Each installation has one tenant, which answers open question 4. The sentence above that lets one deployment serve several tenants no longer applies outside the demo.
- **Client copies:** each client's repository is made from a tagged release and takes fixes from the master. The rules are in `docs/design/RULINGS.md` §13.
- **Consequences:**
  - A fault or a breach in one installation cannot reach another client.
  - Every release must be rolled out once per client. Repeatable installation, upgrades, monitoring and backups therefore matter more, and the cost grows with each client.
  - The more a client copy differs from the master, the harder each upgrade is. That is why adjustments go into configuration first.

## Amendment 1 (2026-12-22): the managed key adapter is OpenBao transit

A client installation needs a managed key adapter before it can start. Nothing paid may be needed, and each client has its own server (L-059, L-064).

- **Adapter.** One client of the Vault Transit HTTP API, run against OpenBao 2.7 (licence MPL-2.0, checked in the project's `LICENSE` file on 2026-12-22). AWS KMS and the other cloud adapters come later behind the same ports.
- **Two keys, two policies.** `pm-session-kek` for browser sessions and `pm-person-data-kek` for person data, each `aes256-gcm96` and **derived**. The API holds one token per policy, read from a mounted file and renewed hourly. Policies: `infra/key-store/policies/`.
- **Binding the owner.** The owner context is the transit `context` of a derived key, not `associated_data`: OpenBao's `rewrap` refuses a ciphertext sealed with associated data. The store ignores the context of a key that is not derived, so the API refuses to use such a key.
- **No upsert.** The global key setting `disable_upsert` is on and the policies grant `update` on use paths, so using a missing key never creates one.
- **Fails closed.** A sealed or unreachable store, a refused token or a timeout (3 s, one retry for a network or server error) fails the operation with a `KEY_STORE_*` reason. The process still starts, so that an operator can unseal the store, and readiness reports `keyStore: down`. A missing token file stops the start.
- **Rotation.** Rotate the key in the store; old versions stay readable. Signing keys are in their own mount, `transit-signing`, and only the operator rotates them. Person keys: `keys:rewrap <tenant>`. Session keys: `keys:rotate-session`, then restart the API. An erased person has no wrapped key, so no rotation brings one back.
- **Erasure and backups.** A database backup taken before an erasure still holds the wrapped key until it expires (ADR-0019 D10.4). A retired key version is kept until the retention of ADR-0019 D5.3 has passed. Only then, and after a rewrap, may `min_decryption_version` be raised and older versions trimmed, which makes wrapped keys in expired backups unreadable.

Packaging is in `infra/key-store/` (Compose, provisioning, runbook) and the Helm chart's optional `keyStore.deploy`. The store is unsealed by hand with three of five shares after a restart; keeping an unseal key on the same server is an opt-in the client accepts in writing. The store has its own backup, kept apart from the database backups and restored before the database, with the escrow of ADR-0019 D5; a database backup alone cannot be decrypted. The session key is not part of what must be recovered: after a restore everyone signs in again.

Outstanding before the first client installation:

- the rotation commands do not yet write an audit event, which ADR-0019 D5.3 requires;
- the escrow-wrapped data key set of ADR-0019 D5.2, with its canary row, is not built. (Status, 2026-12-23: built since. It has not been run on a real server cluster.)

## Amendment 2 (2026-12-23): a failed lock check stops the job, not the start

The "Write-once storage (WORM)" row says that a production deployment refuses to start when the lock
check fails. For the anchors of the audit chain it does not: a configured bucket without object lock
is never written to and the daily verification job fails, while the processes start (leader ruling,
ADR-0019 Amendment 3). A production installation must configure the anchor bucket; readiness reports
`auditAnchor: down` until it has a locked one.
