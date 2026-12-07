# 0009. Host on AWS Middle East (UAE) and deploy with OpenTofu and GitHub OIDC

- **Status:** Accepted
- **Note:** Accepted; production-provider choice superseded by ADR-0012 (AWS remains the reference target)
- **Date:** 2026-12-07
- **Deciders:** leader session. Business-impacting points go to the owner, see the end of this ADR.

## Context

Phase 2 ends with "an empty app deploys to staging" (`docs/ROADMAP.md`). ADR-0004 left hosting open ("AWS me-central-1 or Azure UAE North"). ADR-0005 and spec 01 require all customer data, backups, logs and KMS keys to stay in a UAE region (L-020). This ADR picks a provider, a region and a deployment method. Evidence is in [`docs/research/hosting-provider-matrix.md`](../research/hosting-provider-matrix.md), accessed 2026-12-07. Claims we could not confirm from an official source are marked **UNVERIFIED** there and here. The threat model's open decisions D-03, D-07, D-08 and D-09 ([`docs/security/threat-model.md`](../security/threat-model.md) section 6) land here and are settled below.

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
| AWS | `me-central-1`, 3 zones | Yes for PostgreSQL, Valkey, S3, ECS, EKS, KMS, Secrets Manager, CloudWatch, X-Ray, ALB, STS, SES, WAF and AWS Backup, all listed in AWS's regional services table. Versions and Object Lock in region: confirm at deploy time | Yes (UAE region in scope) | Chosen |
| Azure | UAE North (3 zones) and UAE Central (no zones) | PostgreSQL, Redis, Blob, AKS, Key Vault listed. Valkey, S3 API, Object Lock equivalent **UNVERIFIED** | Yes (both regions) | Strong alternative, a pair of in-country regions |
| Oracle Cloud | UAE East and UAE Central, 1 availability domain each | Most UAE availability **UNVERIFIED** | Claimed, **UNVERIFIED** | Not now |
| Google Cloud | None found in the UAE | n/a | n/a | Out |
| Core42, e& | Resell or sit on Azure, AWS and Oracle | No catalogue read: **UNVERIFIED** | **UNVERIFIED** | Revisit for sovereign or government tenants |

## Decision

**Run production and staging on AWS in `me-central-1` (Middle East, UAE), with OpenTofu for infrastructure and GitHub Actions authenticating to AWS by OIDC. We build OCI images in CI and run them on ECS Fargate.** No other AWS region is used for tenant data, logs or keys.

### Leader decisions (2026-12-07)

| ID | Decision | Reason |
| --- | --- | --- |
| L1 | **Region loss.** For the pilot, accept a single region, `me-central-1`: three-zone high availability, RDS Multi-AZ, and AWS Backup with a vault lock in the same region. Cross-region copies are forbidden for residency. There is no in-country second-provider pair for the pilot. **Subject to the owner's answer to business question 3.** A "no" from the owner, or a government or semi-government customer, reopens this decision | AWS has one UAE region. A second in-country region needs a second provider, which doubles the operating load before the first pilot proves demand |
| L2 | **ECS Fargate for R1.** EKS only for Phase 11 dedicated tenants | Fewer moving parts for a small team. Cluster upgrades and add-ons are not needed yet |
| L3 | **Keycloak may use the same RDS instance in staging and pilot**, as a separate database with its own login role and no grants on the app database. Split it out when load or SLOs require | Saves a database instance. A separate database and role keeps the app and identity data isolated |
| L4 | **Email: Amazon SES in `me-central-1`.** Keycloak SMTP also goes through SES. Sending, DKIM and SPF are confirmed at a staging step | SES is listed for the region in AWS's regional services table. This closes the former UNVERIFIED item |
| L5 | **Push notifications.** Expo, FCM and APNs are outside the UAE. A payload carries only an opaque notification id and a generic title, with no names, project text or personal data. The app fetches the content from the API | Keeps personal and project data inside the UAE (ADR-0005) |
| L6 | **Threat-model rulings** (D-03, D-07, D-08, D-09), see below | Settles the open decisions that depend on hosting |

L6 in detail:

- **D-03, backend-for-frontend.** The web app and the API are served on one origin through ALB path routing: `/api/*` to the API service, everything else to the static web container. This lets the session use a `__Host-` cookie. ADR-0011 is being drafted for the session itself.
- **D-07, per-tenant data keys.** Each tenant has its own data keys, wrapped by one KMS key per environment. A KMS key per tenant is used only for Phase 11 dedicated tenants.
- **D-08, KMS custody.** KMS holds the keys. No CloudHSM for the pilot.
- **D-09, audit anchor.** A daily audit-chain anchor is written to an S3 Object Lock bucket in `me-central-1`. Object Lock availability in the region is confirmed at staging step 4.

### Component mapping (every ADR-0004 component to a named in-region service)

| ADR-0004 component | Staging | Production (pilot) |
| --- | --- | --- |
| API (NestJS/Fastify) and worker | ECS Fargate (ARM) service in `me-central-1`, image from ECR | Same, 3 zones |
| Web (React/Vite SPA) | Static files in an nginx container on Fargate behind the ALB. No CDN. One origin with the API (D-03): ALB rules send `/api/*` to the API service and everything else to the web container | Same |
| PostgreSQL with RLS | RDS for PostgreSQL, single instance. Version pinned after step 5 confirms what the region offers | RDS for PostgreSQL Multi-AZ, PITR on, encryption with a customer-managed KMS key |
| Valkey and BullMQ | Valkey container on Fargate **with no persistence**. BullMQ jobs are lost on restart. Acceptable for staging only | ElastiCache for Valkey, primary plus replica across zones. Valkey availability in region: confirm at deploy time |
| S3-compatible storage | S3 bucket, versioning on, SSE-KMS | Same. Object Lock for legal-hold evidence and the audit anchor (D-09) if step 4 confirms it |
| Keycloak | Fargate service. Its own database and login role on the shared RDS instance, with no grants on the app database (L3) | Same, 2 tasks |
| Gotenberg | Fargate service, internal only | Same, 2 tasks |
| KMS and secrets | AWS KMS customer-managed keys, Secrets Manager | One KMS key per environment wraps per-tenant data keys (D-07). A separate key for the audit anchor and signing |
| Logs, metrics, traces | OpenTelemetry collector sidecar to CloudWatch Logs, CloudWatch metrics and X-Ray, all in `me-central-1` | Same, longer retention |
| Email | Amazon SES in `me-central-1` for the app and for Keycloak SMTP (L4) | Same |
| Push notifications | n/a | Expo, FCM and APNs carry only an opaque id and a generic title (L5) |
| Container registry | ECR | ECR |
| Load balancer, TLS and WAF | ALB with an ACM certificate | Same, plus AWS WAF. WAF and ALB logs stay in region |
| Backups | RDS automated backups | RDS PITR plus AWS Backup with a vault lock in the same region |

### Environments and accounts

- **Local dev:** Docker Compose from the foundation PR, unchanged.
- **AWS accounts** under one AWS Organization: management (billing only), `staging`, `production`, and a `backup` account that receives immutable copies of backups and holds the audit trail. Account separation limits the blast radius of a leaked role.
- **The leader creates the member accounts through Organizations**, not the owner. Each needs its own email address, which the owner supplies (owner action 2).
- **`me-central-1` is an opt-in Region and is disabled by default** ([AWS Regions](https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html), accessed 2026-12-07, which lists it as opt-in "Required"). **It must be enabled in every account, including each member account, before anything is deployed there.** Enable it in the Billing and Cost Management console (Account settings, AWS Regions) or with the AWS CLI command `aws account enable-region --region-name me-central-1`, once per account. Whether the management account can enable it for member accounts in one call is not confirmed here; check the Account Management reference guide when doing step 1. Check the state with `aws account get-region-opt-status --region-name me-central-1`. Enabling can take some time, so do it first.
- **Dedicated-tenant deployments (Phase 11)** reuse the same OpenTofu modules in a new account per tenant, with EKS as an option and a KMS key per tenant. This is a deployment option, not a model change (ADR-0005).

### Infrastructure as code: OpenTofu

OpenTofu, with HCL modules under `infra/tofu/` (`modules/` and `envs/staging`, `envs/production`). Remote state lives in an in-region S3 bucket, encrypted with KMS, with locking. Pin the version at scaffold time after checking the official release page (**UNVERIFIED** today).

| Tool | For | Against |
| --- | --- | --- |
| OpenTofu (chosen) | Open-source, Linux Foundation project, HCL is the most widely known and reviewable format, drop-in compatible with Terraform providers and modules, no licence restriction on how we use it | Smaller commercial ecosystem than Terraform |
| Terraform | Largest ecosystem | HashiCorp's licence changed away from open source and a vendor now controls it. We would gain nothing over OpenTofu |
| Pulumi | Real TypeScript, same language as the monorepo | State and concepts are another thing to learn. Plain HCL diffs are easier for AI workers and the owner's reviewers to check. Revisit if infrastructure logic grows complicated |

### CI/CD and authentication to AWS

- **GitHub Actions with OIDC federation.** A one-time IAM OIDC provider for `token.actions.githubusercontent.com` and one IAM role per environment. **No long-lived AWS keys exist anywhere in GitHub.** GitHub holds only non-secret values (role ARN, region). The role's trust policy pins both claims:
  - `aud` equals `sts.amazonaws.com`;
  - `sub` equals `repo:ahmadmhdnabilalzain-bot/project.management:environment:staging` or `repo:ahmadmhdnabilalzain-bot/project.management:environment:production`, written as exact string matches with no wildcards.
- **Deployment-branch rule (repo-settings change for the owner's local session, L-027).** On both GitHub Environments, `staging` and `production`, set "Deployment branches and tags" to selected branches and allow only `main`. Production also has a required reviewer. Without this rule, any branch could request a token with the environment `sub`.
- Workflows set `permissions: id-token: write, contents: read`, pin actions to commit SHAs, and are added by the leader's follow-up PR, not by this ADR (ENGINEERING_STANDARDS section 7).
- **Pipeline order:** build the image once, tag it with the git SHA, push to ECR, run the migration job, update the service, run the smoke test (`/healthz`, `/readyz`, an RLS check). The same image goes staging then production. Rollback is a redeploy of the previous SHA. Migrations are forward-only (ENGINEERING_STANDARDS section 8).
- **Migrations as a separate job.** An ECS one-off task runs the migration command with the `pm_migrator` secret and has DDL rights. The API service runs only as `pm_app` (no `BYPASSRLS`, not the owner), so a compromised API cannot alter the schema or bypass RLS. The two role secrets are separate Secrets Manager entries with separate task roles.
- **Role bootstrap.** A one-off bootstrap task creates `pm_migrator`, `pm_app` and the Keycloak role from the foundation's role SQL, with generated passwords written straight to Secrets Manager. The task authenticates with the **RDS master password, which RDS manages in Secrets Manager** (RDS-managed master user password). No human and no workflow holds that password, and no password enters OpenTofu state.
- **Secrets.** AWS Secrets Manager, injected into tasks as environment values at start. Secrets never go in the repo, images, logs or GitHub (ENGINEERING_STANDARDS section 7). Rotate on any suspected leak.

### Observability

The API exports OpenTelemetry traces and metrics (OTLP) to a collector sidecar, which writes to CloudWatch and X-Ray in `me-central-1`. Logs are the structured pino JSON from the foundation, with PII redacted in the logger. We do not use a SaaS error tracker or log vendor hosted outside the UAE: that would breach residency. ADR-0004's open "error tracker" choice is therefore CloudWatch plus X-Ray for now, and a self-hosted tracker in the same region is a later option.

### Backups and restore drill

- **Database:** RDS automated backups with point-in-time recovery, retention 14 days in pilot (RPO about 5 to 15 minutes is the service's design, to be **measured** in the drill, not assumed). AWS Backup takes a daily snapshot into a **vault with a vault lock** in the same region, and copies it to a vault in the `backup` account in the same region. **Cross-region copy is forbidden** (L1, residency).
- **Objects:** S3 versioning on, lifecycle rules for old versions, same-region replication to a bucket in the `backup` account. Object Lock in compliance mode on legal-hold prefixes and the audit anchor bucket, if step 4 confirms support.
- **Restore drill:** each quarter, restore the latest database to a new instance from PITR and a sample of objects, run the smoke test, and record measured RPO and RTO in a drill report. The first drill is staging step 13.

## Residency

Staging and production run only in `me-central-1`. The rules below close the places where data could leave the UAE.

- **Global control plane.** IAM, Organizations, global CloudTrail events, Route 53 and billing live outside the region. We accept this as **metadata only, never tenant data**. No tenant name, project text or personal data goes into tags, resource names, IAM policy text, Route 53 records or billing reports.
- **No tenant data reaches CI.** GitHub-hosted runners, logs, caches and artefacts are outside the UAE. Staging uses **synthetic data only**, including fixtures and smoke tests. Production data never enters a workflow, and production smoke tests use synthetic tenants.
- **Region-deny policy.** A service control policy (SCP) on the `staging`, `production` and `backup` accounts denies every action when `aws:RequestedRegion` is not `me-central-1`, except actions in the exemption list below. It also explicitly denies:
  - KMS multi-region keys (`kms:ReplicateKey` and creation of multi-region keys);
  - cross-region backup copy (`backup:StartCopyJob` to another region) and cross-region RDS or S3 replication;
  - cross-region Route 53 query logging;
  - CloudWatch cross-region and cross-account-region sharing.
- **Exemption list (`NotAction`).** The deny uses a `NotAction` list so global services keep working. Without it IAM, billing and DNS break. The list is:
  - `iam:*` (IAM is global);
  - `organizations:*`;
  - `sts:*` (the global STS endpoint, where used; GitHub OIDC uses the regional endpoint in `me-central-1`);
  - `route53:*` and `route53domains:*`;
  - `account:*`, `billing:*`, `budgets:*`, `ce:*`, `cur:*`, `payments:*`, `tax:*` (billing and cost);
  - `support:*` and `health:*` (see the Support rule below);
  - `cloudfront:*` **only if referenced**. We do not use CloudFront (below), so omit it unless a later ADR adds one;
  - `sso:*` and `sso-directory:*` only if IAM Identity Center is used outside the region. IAM Identity Center is listed for `me-central-1`, so the plan is to keep its instance in the region and not exempt these.
  Treat the list as a starting point: the staging bootstrap (step 2) runs the plan against the SCP in a test account and adds any other global action it finds, recording each one here.
- **Support cases.** Never attach tenant data to an AWS Support case. Use identifiers and synthetic reproductions.
- **Logs and edge.** WAF logs and ALB logs go to buckets in `me-central-1`. **No CloudFront** and no other global edge cache holds tenant data.
- **AI calls** outside the UAE stay opt-in per ADR-0008. **Push notifications** carry no personal data (L5).

## Threat model (STRIDE, short)

| Threat | Asset | Mitigation |
| --- | --- | --- |
| Spoofing: a forked repo or another branch assumes the deploy role | AWS roles | Trust policy pins `aud` and `sub` to this repository and the Environment. Both Environments allow deployments only from `main`. Production needs a required reviewer |
| Tampering: CI or a dependency alters an image | Images | Pinned action SHAs, one build promoted across environments, scan images in CI (follow-up) |
| Repudiation: who changed infrastructure | State, deploys | CloudTrail in the `backup` account, PR-reviewed OpenTofu, deploys only from `main` |
| Information disclosure: tenant data in logs, backups, state, CI or support cases | Data | Logger redaction, KMS everywhere, passwords outside state, region-deny policy, synthetic data in CI, no tenant data in Support cases |
| Denial of service: a bad migration or zone loss | Availability | Multi-AZ, expand/contract migrations, rollback by SHA |
| Elevation of privilege: API role can alter schema or bypass RLS | Tenant isolation | `pm_app` has no DDL and no `BYPASSRLS`. The migrator runs only in the migration task. Keycloak's role has no grants on the app database |

## Staging plan

### Technical steps

1. **Enable the region and bootstrap (needs owner actions 1 to 3).** Enable `me-central-1` in every account (see Environments and accounts). The leader creates the member accounts. A short supplied command creates the IAM OIDC provider and one deploy role for `staging`, with the `aud` and `sub` pins above.
2. **State and guard rails.** OpenTofu state bucket and lock in `me-central-1`, a KMS key, and the region-deny SCP with the exemption list. Test the SCP in a throwaway account first and record any extra global action it needs.
3. **Network.** One VPC, private subnets in at least two zones, an S3 gateway endpoint, and one NAT gateway in staging. Interface endpoints are a production decision.
4. **Storage and keys.** KMS keys, S3 buckets with versioning, SSE-KMS and public access blocked. **Test S3 Object Lock in the region** by creating an Object Lock bucket and writing a locked object, and record the result. This also settles the audit-anchor bucket (D-09). If unsupported, amend this ADR before production.
5. **Database.** RDS for PostgreSQL (single instance, smallest size) with the RDS-managed master password. Record the engine versions the region offers and pin the best supported major version. Run the bootstrap task that creates `pm_migrator`, `pm_app` and the Keycloak role.
6. **Registry and images.** ECR repository. CI builds the API image and pushes it by SHA through OIDC.
7. **Compute.** ECS cluster, Fargate services for the API, the web container and the Valkey container (no persistence), the migration task definition, ALB with an ACM certificate and the path rules (`/api/*` to the API, the rest to the web container).
8. **Email.** Verify the staging sending domain in SES, publish DKIM and SPF records, send a test message through the app path and through Keycloak SMTP, and record the result. SES starts in sandbox mode in many regions: whether it does here, and how to leave it, is **UNVERIFIED**; check in this step.
9. **Observability.** OpenTelemetry collector sidecar to CloudWatch and X-Ray, log retention set, one dashboard and the first alarms (5xx rate, readiness failing).
10. **First deploy.** Run migrations as `pm_migrator`, start the API as `pm_app`, then smoke test `/healthz`, `/readyz` and the cross-tenant RLS check against staging, using synthetic data only. Confirm the Compose-tested behaviour holds on RDS.
11. **Pipeline.** `deploy-staging.yml` runs build, push, migrate, deploy and smoke on merge to `main`, using OIDC only (a follow-up PR by the leader, since `.github/**` is not owned by this ADR). Apply the deployment-branch rule on both GitHub Environments.
12. **Budget guard.** A monthly budget alert on the account at the agreed ceiling.
13. **Restore drill 1.** Restore the staging database from PITR to a new instance, run the smoke test, and record the measured recovery time in a drill report under `docs/`. Also confirm the AWS Backup vault lock works in the region.
14. **Teardown test.** Destroy and rebuild staging from OpenTofu in a throwaway state to prove the stack is reproducible.

### Owner actions (unavoidable, at most 5)

1. **Create the AWS management account.** Sign up for an AWS account with the company's billing details and card, and turn on multi-factor sign-in for the owner login. The leader enables the UAE region and creates the member accounts.
2. **Provide one email address for each member account** (`staging`, `production`, `backup`). Each must be unique and not already used for another AWS account. A team mailbox such as `aws-staging@<company-domain>` works, and the owner must be able to receive mail there.
3. **Run one bootstrap command.** Open the AWS CloudShell (a browser terminal; listed for `me-central-1`) and paste the one command the leader supplies. It creates the trust that lets GitHub deploy without passwords. Nothing else is needed from the owner.
4. **Set a monthly budget and choose the staging address.** Tell the leader the maximum monthly spend for staging (the estimate below is about 290 USD) so the budget alert can be set. Pick a name such as `staging.<company-domain>` and, if the company owns a domain, add the DNS records the leader supplies (website and email). Without a domain, staging uses the provider's default address and email testing waits.
5. **Answer the business questions** at the end of this ADR, above all question 1 on government customers and question 3 on region loss.

Repo-settings change for the owner's local session (L-027, not an owner action): the deployment-branch rule on the GitHub Environments `staging` and `production`, allowing only `main`.

## Indicative monthly costs

Indicative, USD per month at 730 hours, list prices with no discounts or tax, accessed 2026-12-07. "Price List" means the rate comes from the AWS Price List API files for `me-central-1` (`https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<service>/current/me-central-1/index.json`). The usage volume is our assumption. "Estimate" lines have no source and are **UNVERIFIED**.

### Staging

Assumptions: one zone, ARM Fargate tasks, database `db.t4g.medium` single instance with 20 GB, 100 GB of files, 10 GB of logs, one NAT gateway with 50 GB of traffic, one ALB at 1 average LCU, always on.

| Line | Basis | USD |
| --- | --- | --- |
| API 0.5 vCPU, 1 GB | Price List: Fargate ARM $0.04208 per vCPU-h, $0.00464 per GB-h | 19 |
| Keycloak 1 vCPU, 2 GB | same | 37 |
| Worker 0.5 vCPU, 1 GB | same | 19 |
| Gotenberg 1 vCPU, 2 GB | same | 37 |
| Web nginx 0.25 vCPU, 0.5 GB | same | 9 |
| Valkey container 0.5 vCPU, 1 GB | same | 19 |
| RDS `db.t4g.medium` single instance | Price List: $0.076 per hour | 55 |
| S3 100 GB | Price List: $0.025 per GB-month | 3 |
| ALB | Price List: $0.028224 per hour plus $0.00896 per LCU-hour | 27 |
| NAT gateway | Price List: $0.0528 per hour plus $0.0528 per GB | 41 |
| CloudWatch Logs 10 GB | Price List: $0.63 per GB ingested, $0.033 per GB-month stored | 7 |
| Secrets Manager 6 secrets | Price List: $0.40 per secret | 2 |
| ECR 5 GB | Price List: $0.10 per GB-month | 1 |
| **Sourced subtotal** | | **277** |
| Estimate: database storage 20 GB (3), KMS keys (3), metrics and X-Ray (5) | no source | 11 |
| **Total** | | **about 290** |

### Pilot-size production

Assumptions: 10 tenants, about 1,000 named users, about 100 concurrent, 3 TB of files, three zones, high availability for every service, 150 GB of logs, three NAT gateways with 500 GB of traffic in total.

| Line | Basis | USD |
| --- | --- | --- |
| API 3 tasks, Worker 2, Keycloak 2, Gotenberg 2 (each 1 vCPU, 2 GB) | Price List: Fargate ARM rates above | 337 |
| Web 2 tasks (0.25 vCPU, 0.5 GB) | same | 19 |
| RDS `db.m7g.large` Multi-AZ | Price List: $0.41 per hour | 299 |
| ElastiCache Valkey `cache.m7g.large`, 2 nodes | Price List: $0.153 per node-hour | 223 |
| S3 3 TB, plus 20% for versions, lock and backup copy | Price List: $0.025 per GB-month | 92 |
| ALB | Price List, 1 average LCU | 27 |
| Three NAT gateways | Price List: $0.0528 per hour each plus $0.0528 per GB | 142 |
| CloudWatch Logs 150 GB | Price List: $0.63 per GB ingested, $0.033 per GB-month | 100 |
| Secrets Manager 12 secrets, ECR 20 GB | Price List | 7 |
| **Sourced subtotal** | | **1,246** |
| Estimate: database storage 500 GB Multi-AZ (140), backup and PITR storage (30), WAF web ACL and requests (30), KMS keys (10), metrics and X-Ray (20), SES (5) | no source | 235 |
| **Total** | | **about 1,480** |

Scale signal, not a plan: the R1 design point of 200 TB of objects costs about 4,970 USD per month in S3 Standard storage alone (51,200 GB at $0.025 plus 153,600 GB at $0.024, Price List). Lifecycle tiers (ADR-0007) are needed well before then.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| AWS `me-central-1` (chosen) | Three zones. Every ADR-0004 component has a managed in-region equivalent. Native S3 API (no shim). DESC Tier 1 covers the region. Mature OIDC federation for GitHub | One UAE region: no in-country disaster-recovery region. Small cache types (ElastiCache `t4g`) not priced there. Opt-in region that must be enabled per account | Chosen |
| Azure UAE North plus UAE Central | Two in-country regions (a real in-country DR pair). DESC covers both. Three zones in UAE North | UAE Central has no zones. Blob is not S3 (needs an abstraction or shim). Valkey and Object Lock equivalents **UNVERIFIED**. More services to confirm | Second choice. Becomes first if in-country regional DR is demanded (L1 revisit) |
| Oracle Cloud Dubai plus Abu Dhabi | Two in-country regions. Competitive unit prices | One availability domain per region. UAE availability of managed PostgreSQL, cache and vault **UNVERIFIED**. Smallest CI and tooling ecosystem for our stack | Too many unknowns today |
| Google Cloud | Strong container and data services | No UAE region found | Cannot meet residency |
| Core42 or e& sovereign cloud | Sovereign positioning, local operations, government trust | They sit on Azure, AWS or Oracle platforms and add a reseller layer. No service catalogue or price confirmed | Revisit for sovereign or government tenants |
| Kubernetes (EKS) from day one | Portable, richer for dedicated tenants | Cluster upgrades and add-ons are extra work for a small team | ECS Fargate first (L2). EKS is a Phase 11 option |
| Terraform or Pulumi instead of OpenTofu | See the IaC table | See the IaC table | OpenTofu chosen |

## Consequences

- **Positive:** the Phase 2 exit criterion becomes reachable. Residency has technical guard rails. There are no long-lived cloud keys in CI. The app role cannot change the schema. Everything is reproducible from the repository.
- **Negative:**
  - **Regional risk (L1).** AWS has one UAE region, so a regional outage or loss cannot be recovered in-country. For the pilot we accept it: three-zone high availability, RDS Multi-AZ and a same-region vault lock cover zone failure, logical errors and tampering. Restoring in another country would break residency and is forbidden. The 4-hour RTO holds for zone failure and for logical restores, not for loss of the region. This acceptance is subject to the owner's answer to business question 3.
  - The smallest ElastiCache type priced in the region is large, so staging runs Valkey as a container (with no persistence) and production pays for two `m7g.large` nodes.
  - Cloud-specific services (RDS, ElastiCache, Fargate, KMS) tie us to AWS, partly softened by standard PostgreSQL, S3 and Valkey APIs and the OpenTofu modules.
  - Keycloak shares the RDS instance in the pilot (L3), so a database incident touches identity and the app together until it is split.
- **Follow-ups:**
  - The leader adds the deploy workflows (`.github/**`) and `infra/tofu/` after this ADR.
  - Staging steps 4, 5, 8 and 10 settle what the regional table lists only at service level: Object Lock, PostgreSQL versions, SES sending, RLS on RDS. If any fails, amend this ADR before production.
  - Confirm Valkey, AWS Backup vault lock and WAF features at deploy time, since AWS's regional table lists services, not features.
  - Verify PDPL Articles 22 and 23, DESC applicability and any Abu Dhabi or federal rule through official pages (the local session's research route) before a government pilot.
  - ADR-0011 records the browser session (D-03). Add image scanning and signing to CI.
  - The owner's local session applies the GitHub Environment deployment-branch rule.
- **Revisit when:** the owner answers "no" to business question 3, a customer or regulator requires in-country regional disaster recovery (then evaluate Azure UAE North plus Central), a government or semi-government customer is signed, a government tenant needs a named sovereign provider (Core42 or e&), the AWS UAE price or service gaps prove material, Keycloak load or an SLO requires its own database, or the first quarterly restore drill misses RPO 15 minutes or RTO 4 hours.

### Business questions for the owner

1. Will any pilot customer be a government or semi-government entity?
2. What monthly cloud budget is acceptable for staging and for the pilot?
3. Is "no in-country recovery from the loss of a whole region" acceptable for the pilot, or must the contract promise it? A "no" reopens L1.
