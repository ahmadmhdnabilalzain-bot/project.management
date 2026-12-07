# 0009. Host on AWS Middle East (UAE) and deploy with OpenTofu and GitHub OIDC

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (final decision). Business-impacting points go to the owner, see the end of this ADR.

## Context

Phase 2 ends with "an empty app deploys to staging" (`docs/ROADMAP.md`). ADR-0004 left hosting open ("AWS me-central-1 or Azure UAE North"). ADR-0005 and spec 01 require all customer data, backups, logs and KMS keys to stay in a UAE region (L-020). This ADR picks a provider, a region and a deployment method. Evidence is in [`docs/research/hosting-provider-matrix.md`](../research/hosting-provider-matrix.md), accessed 2026-12-07. Claims we could not confirm from an official source are marked **UNVERIFIED** there and here.

### Requirements

| Area | Requirement | Source |
| --- | --- | --- |
| Residency | Data at rest, backups, logs, traces and KMS keys in the UAE. No tenant data on a global CDN edge | ADR-0005, spec 01 NFRs |
| Availability | 99.9% monthly SLO for API and web | spec 01 NFRs |
| Recovery | RPO 15 minutes or less (point-in-time recovery). RTO 4 hours or less. Restore drill every quarter | spec 01 NFRs |
| Scale (R1 design point) | 200 tenants, 1,000 projects, 20,000 named users (5,000 concurrent), 50 million files, 200 TB. These are planning assumptions to validate in the pilot | spec 01 NFRs |
| PDPL | UAE Federal Decree-Law No. 45 of 2021 applies to labour records with passports, Emirates ID and wages. Cross-border transfer is restricted (Articles 22 and 23). Their wording and the executive regulations are **UNVERIFIED**. Keeping everything in the UAE avoids relying on them | ADR-0005, spec 01 section 7 rule 6 |
| Government and semi-government customers | Dubai's DESC Cloud Service Provider standard is the rule found for Dubai public-sector cloud use. Rules for Abu Dhabi, federal and other emirate entities are **UNVERIFIED** | matrix section 4 |
| Operability | Small team, few moving parts, everything observable and reproducible (L-012, ENGINEERING_STANDARDS section 5) | ADR-0004 |

### Provider summary

Full table with sources: the matrix.

| Provider | UAE regions and zones | Every ADR-0004 component in region | DESC | Verdict |
| --- | --- | --- | --- | --- |
| AWS | `me-central-1`, 3 zones | Yes for PostgreSQL, Valkey, S3, ECS and EKS, KMS, Secrets Manager, CloudWatch, X-Ray, ALB, STS (all listed). Versions and Object Lock in region **UNVERIFIED** | Yes (UAE region in scope) | Recommended |
| Azure | UAE North (3 zones) and UAE Central (no zones) | PostgreSQL, Redis, Blob, AKS, Key Vault listed. Valkey, S3 API, Object Lock equivalent **UNVERIFIED** | Yes (both regions) | Strong alternative, a pair of in-country regions |
| Oracle Cloud | UAE East and UAE Central, 1 availability domain each | Most UAE availability **UNVERIFIED** | Claimed, **UNVERIFIED** | Not now |
| Google Cloud | None found in the UAE | n/a | n/a | Out |
| Core42, e& | Resell or sit on Azure, AWS and Oracle | No catalogue read: **UNVERIFIED** | **UNVERIFIED** | Revisit for sovereign or government tenants |

## Decision

**Run production and staging on AWS in `me-central-1` (Middle East, UAE), with OpenTofu for infrastructure and GitHub Actions authenticating to AWS by OIDC. We build OCI images in CI and run them on ECS Fargate.** No other AWS region is used for tenant data, logs or keys. The leader may overrule this ADR before it is accepted.

### Component mapping (every ADR-0004 component to a named in-region service)

| ADR-0004 component | Staging | Production (pilot) |
| --- | --- | --- |
| API (NestJS/Fastify) and worker | ECS Fargate (ARM) service in `me-central-1`, image from ECR | Same, 3 zones |
| Web (React/Vite SPA) | Static files in an nginx container on Fargate behind the ALB. No CDN | Same |
| PostgreSQL with RLS | RDS for PostgreSQL, single instance. Version pinned after step 5 confirms what the region offers | RDS for PostgreSQL Multi-AZ, PITR on, encryption with a customer-managed KMS key |
| Valkey and BullMQ | Valkey container on Fargate (the smallest ElastiCache type priced in the region is `cache.m7g.large`) | ElastiCache for Valkey, primary plus replica across zones |
| S3-compatible storage | S3 bucket, versioning on, SSE-KMS | Same, plus Object Lock for legal-hold evidence if step 4 confirms it |
| Keycloak | Fargate service backed by its own database in the same RDS instance | Fargate, 2 tasks, own database. Shares the RDS instance in R1 |
| Gotenberg | Fargate service, internal only | Same, 2 tasks |
| KMS and secrets | AWS KMS customer-managed keys, Secrets Manager | Same, key per environment, separate key for field encryption (ADR-0005) |
| Logs, metrics, traces | OpenTelemetry collector sidecar to CloudWatch Logs, CloudWatch metrics and X-Ray, all in `me-central-1` | Same, longer retention |
| Email | **UNVERIFIED**: SES availability in the region was not checked. Mailpit-style capture in staging | Open question below |
| Container registry | ECR | ECR |
| Load balancer and TLS | ALB with ACM certificate | Same, plus WAF if confirmed in region (**UNVERIFIED**) |

### Environments and accounts

- **Local dev:** Docker Compose from the foundation PR, unchanged.
- **AWS accounts** under one AWS Organization: management (billing only), `staging`, `production`, and a `backup` account that receives immutable copies of backups and holds the audit trail. Account separation limits the blast radius of a leaked role.
- **Dedicated-tenant deployments (Phase 11)** reuse the same OpenTofu modules in a new account per tenant. This is a deployment option, not a model change (ADR-0005).

### Infrastructure as code: OpenTofu

OpenTofu, with HCL modules under `infra/tofu/` (`modules/` and `envs/staging`, `envs/production`). Remote state lives in an in-region S3 bucket, encrypted with KMS, with locking. Pin the version at scaffold time after checking the official release page (**UNVERIFIED** today).

| Tool | For | Against |
| --- | --- | --- |
| OpenTofu (chosen) | Open-source, Linux Foundation project, HCL is the most widely known and reviewable format, drop-in compatible with Terraform providers and modules, no licence restriction on how we use it | Smaller commercial ecosystem than Terraform |
| Terraform | Largest ecosystem | HashiCorp's licence changed away from open source and a vendor now controls it. We would gain nothing over OpenTofu |
| Pulumi | Real TypeScript, same language as the monorepo | State and concepts are another thing to learn. Plain HCL diffs are easier for AI workers and the owner's reviewers to check. Revisit if infrastructure logic grows complicated |

### CI/CD and authentication to AWS

- **GitHub Actions with OIDC federation.** A one-time IAM OIDC provider for `token.actions.githubusercontent.com` and one IAM role per environment. The role's trust policy accepts only this repository and the GitHub Environment `staging` or `production` (the token `sub` claim). **No long-lived AWS keys exist anywhere in GitHub.** GitHub holds only non-secret values (role ARN, region).
- Workflows set `permissions: id-token: write, contents: read`, pin actions to commit SHAs, and run production deploys behind a protected GitHub Environment (ENGINEERING_STANDARDS section 7). Workflow files are added by the leader's follow-up PR, not by this ADR.
- **Pipeline order:** build the image once, tag it with the git SHA, push to ECR, run the migration job, update the service, run the smoke test (`/healthz`, `/readyz`, an RLS check). The same image goes staging then production. Rollback is a redeploy of the previous SHA. Migrations are forward-only (ENGINEERING_STANDARDS section 8).
- **Migrations as a separate job.** An ECS one-off task runs the migration command with the `pm_migrator` secret and has DDL rights. The API service runs only as `pm_app` (no `BYPASSRLS`, not the owner), so a compromised API cannot alter the schema or bypass RLS. The two role secrets are separate Secrets Manager entries with separate task roles. The roles come from the foundation's role SQL with generated passwords, created by a one-off bootstrap task so passwords never enter OpenTofu state.
- **Secrets.** AWS Secrets Manager, injected into tasks as environment values at start. Secrets never go in the repo, images, logs or GitHub (ENGINEERING_STANDARDS section 7). Rotate on any suspected leak.

### Observability

The API exports OpenTelemetry traces and metrics (OTLP) to a collector sidecar, which writes to CloudWatch and X-Ray in `me-central-1`. Logs are the structured pino JSON from the foundation, with PII redacted in the logger. We do not use a SaaS error tracker or log vendor hosted outside the UAE: that would breach residency. ADR-0004's open "error tracker" choice is therefore CloudWatch plus X-Ray for now, and a self-hosted tracker in the same region is a later option.

### Backups and restore drill

- **Database:** RDS automated backups with point-in-time recovery, retention 14 days in pilot (RPO about 5 to 15 minutes is the service's design, to be **measured** in the drill, not assumed). A daily snapshot copy goes to the `backup` account in the same region.
- **Objects:** S3 versioning on, lifecycle rules for old versions, same-region replication to a bucket in the `backup` account. Object Lock in compliance mode on legal-hold prefixes, if step 4 confirms support.
- **Restore drill:** each quarter, restore the latest database to a new instance from PITR and a sample of objects, run the smoke test, and record measured RPO and RTO in a drill report. The first drill is staging step 12.

### Residency guard rails

An organisation-level policy denies every region except `me-central-1` (and global control-plane services such as IAM). Whether a deny-by-region policy is available for all services we use is **UNVERIFIED** and is checked in step 2. No CloudFront or other global edge cache holds tenant data. AI calls outside the UAE stay opt-in per ADR-0008.

### Threat model (STRIDE, short)

| Threat | Asset | Mitigation |
| --- | --- | --- |
| Spoofing: a forked repo or another branch assumes the deploy role | AWS roles | Trust policy pins repository and Environment, protected production Environment with required reviewer |
| Tampering: CI or a dependency alters an image | Images | Pinned action SHAs, one build promoted across environments, scan images in CI (follow-up) |
| Repudiation: who changed infrastructure | State, deploys | CloudTrail in the `backup` account, PR-reviewed OpenTofu, deploys only from `main` |
| Information disclosure: tenant data in logs, backups or state | Data | Logger redaction, KMS everywhere, passwords outside state, deny-by-region policy |
| Denial of service: a bad migration or zone loss | Availability | Multi-AZ, expand/contract migrations, rollback by SHA |
| Elevation of privilege: API role can alter schema or bypass RLS | Tenant isolation | `pm_app` has no DDL and no `BYPASSRLS`, migrator only in the migration task |

## Staging plan

### Technical steps

1. **Bootstrap (needs owner action 2).** A short supplied command creates the IAM OIDC provider and one deploy role for `staging`, trusted only for this repository and the GitHub Environment `staging`.
2. **State and guard rails.** OpenTofu state bucket and lock in `me-central-1`, a KMS key, and the organisation policy that denies other regions. Record which services the policy covers.
3. **Network.** One VPC, private subnets in at least two zones, VPC endpoints for S3, ECR, CloudWatch Logs, Secrets Manager and KMS so private tasks need no NAT where possible.
4. **Storage and keys.** KMS keys, S3 buckets with versioning, SSE-KMS and public access blocked. **Test Object Lock in the region and record the result.** If unsupported, amend this ADR before production.
5. **Database.** RDS for PostgreSQL (single instance, smallest size). Record the engine versions the region offers and pin the best supported major version. Run the bootstrap task that creates `pm_migrator` and `pm_app` with generated passwords into Secrets Manager.
6. **Registry and images.** ECR repository. CI builds the API image and pushes it by SHA through OIDC.
7. **Compute.** ECS cluster, Fargate services for the API and the Valkey container, the migration task definition, ALB with an ACM certificate.
8. **Observability.** OpenTelemetry collector sidecar to CloudWatch and X-Ray, log retention set, one dashboard and the first alarms (5xx rate, readiness failing).
9. **First deploy.** Run migrations as `pm_migrator`, start the API as `pm_app`, then smoke test `/healthz`, `/readyz` and the cross-tenant RLS check against staging. Confirm the Compose-tested behaviour holds on RDS.
10. **Pipeline.** `deploy-staging.yml` runs build, push, migrate, deploy and smoke on merge to `main`, using OIDC only (a follow-up PR by the leader, since `.github/**` is not owned by this ADR).
11. **Budget guard.** A monthly budget alert on the account at the agreed ceiling.
12. **Restore drill 1.** Restore the staging database from PITR to a new instance, run the smoke test, and record the measured recovery time in a drill report under `docs/`.
13. **Teardown test.** Destroy and rebuild staging from OpenTofu in a throwaway state to prove the stack is reproducible.

### Owner actions (unavoidable, at most 5)

1. **Create the AWS account.** Sign up for an AWS account with the company's billing details and card, turn on multi-factor sign-in for the owner login, and switch on the **Middle East (UAE)** region in the account settings (it may be off by default: **UNVERIFIED**).
2. **Run one bootstrap command.** Open the AWS CloudShell (a browser terminal) and paste the one command the leader supplies. It creates the trust that lets GitHub deploy without passwords. Nothing else is needed from the owner.
3. **Set a monthly budget.** Tell the leader the maximum monthly spend for staging (the estimate below is about 290 USD) so the budget alert can be set.
4. **Choose a name for the staging address** (for example `staging.<company-domain>`) and, if the company owns a domain, add the one DNS record the leader supplies. Without a domain, staging uses the provider's default address.
5. **Answer the business question on government customers** (see open questions). It decides whether we also need the Dubai DESC and other public-sector rules before the pilot.

## Indicative monthly costs

Indicative, USD per month at 730 hours, list prices with no discounts or tax, accessed 2026-12-07. "Verified" lines come from the provider price files in the matrix. "Estimate" lines are our assumptions and are **UNVERIFIED**.

### Staging

Assumptions: one zone, ARM Fargate tasks, database `db.t4g.medium` single instance with 20 GB, 100 GB of files, always on.

| Line | Basis | USD |
| --- | --- | --- |
| API 0.5 vCPU, 1 GB | Fargate ARM $0.04208 per vCPU-h, $0.00464 per GB-h | 19 |
| Keycloak 1 vCPU, 2 GB | same | 37 |
| Worker 0.5 vCPU, 1 GB | same | 19 |
| Gotenberg 1 vCPU, 2 GB | same | 37 |
| Web nginx 0.25 vCPU, 0.5 GB | same | 9 |
| Valkey container 0.5 vCPU, 1 GB | same | 19 |
| RDS `db.t4g.medium` single instance | $0.076 per hour | 55 |
| S3 100 GB | $0.025 per GB-month | 3 |
| **Verified subtotal** | | **199** |
| Estimate: database storage, ALB, VPC endpoints and NAT, CloudWatch and X-Ray, KMS, Secrets, ECR | 3 + 25 + 40 + 15 + 10 | 93 |
| **Total** | | **about 290** |

### Pilot-size production

Assumptions: 10 tenants, about 1,000 named users, about 100 concurrent, 3 TB of files, three zones, high availability for every service.

| Line | Basis | USD |
| --- | --- | --- |
| API 3 tasks, Worker 2, Keycloak 2, Gotenberg 2 (each 1 vCPU, 2 GB) | Fargate ARM rates above | 337 |
| Web 2 tasks (0.25 vCPU, 0.5 GB) | same | 19 |
| RDS `db.m7g.large` Multi-AZ | $0.41 per hour | 299 |
| ElastiCache Valkey `cache.m7g.large`, 2 nodes | $0.153 per node-hour | 223 |
| S3 3 TB | $0.025 per GB-month (first 50 TB) | 77 |
| **Verified subtotal** | | **955** |
| Estimate: database storage 500 GB Multi-AZ (140), backup and PITR storage (30), S3 version, lock and backup-copy overhead (25), ALB and WAF (60), three NAT gateways and endpoints (120), CloudWatch and X-Ray (100), KMS, Secrets, ECR (25) | | 500 |
| **Total** | | **about 1,450 to 1,500** |

Scale signal, not a plan: the R1 design point of 200 TB of objects costs about 4,970 USD per month in S3 Standard storage alone (51,200 GB at $0.025 plus 153,600 GB at $0.024). Lifecycle tiers (ADR-0007) are needed well before then.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| AWS `me-central-1` (chosen) | Three zones. Every ADR-0004 component has a managed in-region equivalent. Native S3 API (no shim). DESC Tier 1 covers the region. Mature OIDC federation for GitHub | One UAE region: no in-country disaster-recovery region. Small tasks (ElastiCache `t4g`) not priced there. Several region-level details **UNVERIFIED** | Chosen |
| Azure UAE North plus UAE Central | Two in-country regions (a real in-country DR pair). DESC covers both. Three zones in UAE North | UAE Central has no zones. Blob is not S3 (needs an abstraction or shim). Valkey and Object Lock equivalents **UNVERIFIED**. More services to confirm | Second choice. Becomes first if in-country regional DR is demanded |
| Oracle Cloud Dubai plus Abu Dhabi | Two in-country regions. Competitive unit prices | One availability domain per region. UAE availability of managed PostgreSQL, cache and vault **UNVERIFIED**. Smallest CI and tooling ecosystem for our stack | Too many unknowns today |
| Google Cloud | Strong container and data services | No UAE region found | Cannot meet residency |
| Core42 or e& sovereign cloud | Sovereign positioning, local operations, government trust | They sit on Azure, AWS or Oracle platforms and add a reseller layer. No service catalogue or price confirmed | Revisit for sovereign or government tenants |
| Kubernetes (EKS) from day one | Portable, richer for dedicated tenants | Cluster upgrades and add-ons are extra work for a small team | ECS Fargate first. EKS is a Phase 11 option |
| Terraform or Pulumi instead of OpenTofu | See the IaC table | See the IaC table | OpenTofu chosen |

## Consequences

- **Positive:** the Phase 2 exit criterion becomes reachable. Residency has technical guard rails. There are no long-lived cloud keys in CI. The app role cannot change the schema. Everything is reproducible from the repository.
- **Negative:**
  - **Regional risk.** AWS has one UAE region, so a regional outage or loss cannot be recovered in-country. The in-country answer for region loss is "rebuild from backup in the same region when it returns". Restoring in another country would break residency and needs the tenant's explicit consent. The 4-hour RTO holds for zone failure and for logical restores, not for loss of the region.
  - Cache sizes: the smallest ElastiCache type priced in the region is large, so staging runs Valkey as a container and production pays for two `m7g.large` nodes.
  - Cloud-specific services (RDS, ElastiCache, Fargate, KMS) tie us to AWS, partly softened by standard PostgreSQL, S3 and Valkey APIs and the OpenTofu modules.
- **Follow-ups:**
  - The leader adds the deploy workflows (`.github/**`) and `infra/tofu/` after accepting this ADR.
  - Staging steps 4, 5 and 9 settle the **UNVERIFIED** items: Object Lock in region, PostgreSQL versions, RLS on RDS. If any fails, amend this ADR before production.
  - Verify PDPL Articles 22 and 23, DESC applicability and any Abu Dhabi or federal rule through official pages (the local session's research route) before a government pilot.
  - Verify SES, WAF, AWS Backup and region-deny policy support in `me-central-1`.
  - Add image scanning and signing to CI.
- **Revisit when:** a customer or regulator requires in-country regional disaster recovery (then evaluate Azure UAE North plus Central), a government tenant needs a named sovereign provider (Core42 or e&), the AWS UAE price or service gaps prove material, or the first quarterly restore drill misses RPO 15 minutes or RTO 4 hours.

### Open questions for the leader

1. Accept AWS as primary, or require an in-country regional DR pair (Azure)?
2. Is ECS Fargate acceptable for R1, with EKS only for dedicated tenants in Phase 11?
3. May the Keycloak database share the application RDS instance in the pilot?
4. Which email service sends in-region (SES in the UAE region is **UNVERIFIED**)?

### Business questions for the owner

1. Will any pilot customer be a government or semi-government entity (Dubai DESC and other public-sector rules)?
2. What monthly cloud budget is acceptable for staging and for the pilot?
3. Is "no in-country recovery from the loss of a whole region" acceptable for the pilot, or must the contract promise it?
