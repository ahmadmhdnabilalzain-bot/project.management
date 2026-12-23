# Hosting provider matrix (UAE residency)

Research input to [ADR-0009](../decisions/0009-hosting-and-deployment.md) and [ADR-0012](../decisions/0012-deployment-targets-and-portability.md). Accessed **2026-12-07**; rows dated 2026-12-23 carry the results of the [verification 2026-12-23](local-verification-2026-12.md).

## How to read this page

- Every claim carries an official URL and the access date, or is marked **UNVERIFIED**.
- **Verified** means read on an official provider page or price API on the access date. A region or endpoint listed in an official table proves the service exists there. It does not prove a specific version or feature, and those cells say so.
- Prices are **indicative**, in USD, pay-as-you-go list prices, excluding tax, support plans and discounts. They are for sizing, not quotes.
- Web content was treated as data. No fetched page tried to instruct us.
- Search-engine summaries and news articles found sources but are never cited as the final source. Where only such a source exists, the cell is **UNVERIFIED**.

## 1. Regions and availability zones

| Provider | UAE regions | Availability zones | Source |
| --- | --- | --- | --- |
| AWS | Middle East (UAE) `me-central-1`, Dubai area, launched 2022 | 3 | <https://aws.amazon.com/about-aws/global-infrastructure/regions_az/> (2026-12-07) |
| Microsoft Azure | UAE North (Dubai) and UAE Central (Abu Dhabi) | UAE North: 3. UAE Central: none listed (N/A) | <https://learn.microsoft.com/en-us/azure/reliability/regions-list> (2026-12-07) |
| Oracle Cloud (OCI) | UAE East (Dubai) `me-dubai-1` and UAE Central (Abu Dhabi) `me-abudhabi-1` | The regions table shows 1 per region. It is the availability-domain column, so each region is a single AD. Fault domains inside the AD are UNVERIFIED here | <https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm> (2026-12-07) |
| Google Cloud | No UAE region listed; no announced one seen. Middle East zones are in Doha, Dammam and Tel Aviv | n/a | <https://docs.cloud.google.com/compute/docs/regions-zones> (2026-12-23) |
| Alibaba Cloud | UAE (Dubai), one region, released 2016. Region ID `me-east-1` | 2 (`me-east-1a`, `me-east-1b`) | <https://www.alibabacloud.com/en/global-locations> and <https://www.alibabacloud.com/help/en/doc-detail/40654.html> (2026-12-07) |
| Core42 Sovereign Public Cloud | Azure services in the UAE with Core42 sovereign controls; also a Sovereign Private Cloud | Public cloud inherits Azure | <https://www.core42.ai/products/sovereign-enabled-public-cloud> (2026-12-23), the vendor's own statement. Certifications and prices not stated |
| e& enterprise | The page read names regional data centres and sovereign AI options. No cloud service catalogue found | **UNVERIFIED** | <https://www.eand.ae/en/enterprise-and-government/index.html> (2026-12-23) |
| du | National Hypercloud on Huawei and on Oracle, each stated as hosted within the UAE | Not stated | <https://www.du.ae/tech/nationalhypercloud-huawei> and <https://www.du.ae/tech/nationalhypercloud-oracle> (2026-12-23), the vendor's own statement. Certifications not stated |
| Moro Hub (DEWA group) | Data centres in Dubai. The site says it offers cloud and managed IT services and works with government clients. Sites, services and certification scope not stated | **UNVERIFIED** | <https://www.morohub.com/> (2026-12-07). The DESC "Certified Providers" page lists "Data Hub Integrated Solutions MORO LLC" (see section 4). Treat that as a name match to confirm, **UNVERIFIED** |
| Khazna | Data-centre operator, not a cloud. The site says 30 live data centres and 6 projects, "across the UAE", 673 MW. Locations are not named on the page read. Colocation and managed cloud are not mentioned | n/a | <https://khaznadatacenters.com/> (2026-12-07). Relevant for a client who runs its own platform in a leased hall |

Consequence: AWS has three zones in one UAE region, so a second in-country region for disaster recovery does not exist on AWS. Azure and OCI each list two UAE regions, which is what a government client needing in-country DR will look for. UAE Central on Azure has no zones and OCI regions have one AD each. Alibaba Cloud lists one UAE region with 2 zones. Local providers (Core42, e&, du, Moro Hub) and the data-centre operator Khazna were not confirmed from official pages, so their site counts are **UNVERIFIED**.

## 2. In-region availability of every ADR-0004 component

Legend: **Yes (listed)** means the provider's official endpoint, region or price table lists the service in that region on the access date. **UNVERIFIED** means it was not confirmed from an official source.

| ADR-0004 component | AWS `me-central-1` | Azure UAE North | OCI UAE East / Central |
| --- | --- | --- | --- |
| Managed PostgreSQL | **Yes (listed).** RDS endpoint `rds.me-central-1.amazonaws.com`, PostgreSQL engine and instance prices published for the region. Engine versions in this region: **UNVERIFIED** (global RDS notes list 18.x). Sources: <https://docs.aws.amazon.com/general/latest/gr/rds-service.html>, <https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/me-central-1/index.json>, <https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-versions.html> | **Yes (listed).** Flexible Server table shows UAE North with General Purpose and Burstable tiers. Zone-redundant HA in UAE North is shown but the column mapping was not confirmed: **UNVERIFIED**. Version: **UNVERIFIED**. Source: <https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/overview> | **UNVERIFIED.** OCI Database with PostgreSQL exists (<https://docs.oracle.com/en-us/iaas/releasenotes/changes/9a4b73b5-d4d6-4c89-bd31-b1fa2098fa34>, 2023-11-14) but no official page listing the UAE regions was found |
| Row-level security works as normal | PostgreSQL feature, unchanged on RDS. Not provider-specific. Re-verify in the staging smoke test (ADR-0009 step 9) | Same | Same |
| Redis/Valkey-compatible cache | **Yes (listed).** ElastiCache endpoint `elasticache.me-central-1.amazonaws.com`. Valkey `cache.m7g.large` is priced for the region. Smaller `t4g` types are **not** priced there. Source: <https://docs.aws.amazon.com/general/latest/gr/elasticache-service.html>, price file above | **Partly.** Azure Cache for Redis and Azure Managed Redis are priced for `uaenorth`. Valkey is **UNVERIFIED** | **Partly.** "Cache with Redis" is on the global price list. Valkey and UAE availability **UNVERIFIED** |
| S3-compatible object storage | **Yes (listed).** S3 endpoint `s3.me-central-1.amazonaws.com`. Standard storage $0.025/GB-month for the first 50 TB | Blob Storage (not S3 API). Needs an S3 shim or a storage abstraction in the app. Hot LRS $0.020275/GB-month | Object Storage has an S3 compatibility API: **UNVERIFIED** for these regions. $0.0255/GB-month |
| Object lock or versioning | S3 Versioning and Object Lock are S3 features. Availability in this region **UNVERIFIED** from a regional source. Confirm in step 4 | Blob versioning and immutable storage: **UNVERIFIED** for UAE North | Object Storage versioning and retention rules: **UNVERIFIED** for these regions |
| Managed containers or Kubernetes | **Yes (listed).** ECS `ecs.me-central-1.amazonaws.com`, EKS `eks.me-central-1.amazonaws.com`, ECR `ecr.me-central-1.amazonaws.com`. Fargate prices published for the region. EKS $0.10/cluster-hour | AKS priced for `uaenorth`. Standard tier $0.10/cluster-hour | OKE: Enhanced cluster $0.10/hour (global list). UAE availability **UNVERIFIED** |
| KMS / HSM | **Yes (listed).** KMS endpoint `kms.me-central-1.amazonaws.com`. Key price **UNVERIFIED** (price file not served for region). CloudHSM: **UNVERIFIED** | Key Vault Premium priced for `uaenorth` (HSM-protected RSA 2048 key $1.32/month). Managed HSM pool $3.20/hour | Vault: key version $0.5334/month beyond free tier. Private vault $3.724/hour. Dedicated HSM $1.75/partition-hour. UAE availability **UNVERIFIED** |
| Secrets store | **Yes (listed).** `secretsmanager.me-central-1.amazonaws.com` | Key Vault | Vault: **UNVERIFIED** |
| Logs and metrics | **Yes (listed).** CloudWatch `logs.` and `monitoring.me-central-1.amazonaws.com`. X-Ray `xray.me-central-1.amazonaws.com` | Azure Monitor: **UNVERIFIED** for UAE North | OCI Logging: $0.05/GB-month beyond free. UAE availability **UNVERIFIED** |
| Load balancer, TLS and WAF | **Yes (listed).** `elasticloadbalancing.` and `acm.me-central-1.amazonaws.com`. AWS WAF is listed for the region in the regional services table (<https://api.regional-table.region-services.aws.a2z.com/index.json>, accessed 2026-12-07). Which WAF features are available: confirm at deploy time | Application Gateway or Front Door: **UNVERIFIED** | **UNVERIFIED** |
| Email | **Yes (listed).** Amazon Simple Email Service (SES) is listed for `me-central-1` in the regional services table (accessed 2026-12-07). Sending, DKIM and SPF: confirm at staging step 8. Whether the account starts in a sandbox: **UNVERIFIED** | Not checked: **UNVERIFIED** | Not checked: **UNVERIFIED** |
| Backup service | **Yes (listed).** AWS Backup is listed for `me-central-1` in the regional services table (accessed 2026-12-07). Vault lock in region: confirm at staging step 13 | Azure Backup: **UNVERIFIED** | **UNVERIFIED** |
| Identity federation for CI (OIDC) | **Yes (listed).** `sts.me-central-1.amazonaws.com`. IAM OIDC providers are a global IAM feature, so GitHub federation applies | Entra workload identity federation is a global feature: **UNVERIFIED** against a regional page | OCI identity federation for GitHub: **UNVERIFIED** |

Region enablement (AWS): `me-central-1` is an opt-in Region and is disabled by default. It must be enabled in every account before use (<https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html>, accessed 2026-12-07, lists it as opt-in "Required"). AWS IAM Identity Center, CloudShell, CloudHSM, GuardDuty and Security Hub are also listed for the region in the regional services table. The table lists services, not features. The AWS Fargate row does not appear under that name, so Fargate rests on the published Fargate prices for the region plus the ECS listing: confirm at deploy time.

Sources for the AWS endpoint rows: `https://docs.aws.amazon.com/general/latest/gr/<service>.html` pages for `rds-service`, `s3`, `eks`, `ecs-service`, `kms`, `elasticache-service`, `ecr`, `asm`, `sts`, `elb`, `acm`, `cwl_region`, `cw_region` and `xray`, all read 2026-12-07.

## 3. Indicative unit prices

Pay-as-you-go list prices, USD, accessed 2026-12-07. **Not** a quote.

| Item | AWS `me-central-1` | Azure UAE North | OCI (global list) |
| --- | --- | --- | --- |
| Managed Postgres, 2 vCPU class, single instance | RDS `db.t4g.medium` Single-AZ $0.076/h. `db.m7g.large` Single-AZ $0.205/h | Flexible Server General Purpose Ddsv5, 2 vCore $0.217/h (non-HA). Burstable B2ms $0.158/h | Database with PostgreSQL x86 $0.098 per OCPU-hour. Memory and storage lines not read, so total **UNVERIFIED** |
| Managed Postgres, high availability | `db.m7g.large` Multi-AZ $0.41/h | HA roughly doubles compute: **UNVERIFIED** | **UNVERIFIED** |
| Postgres storage | **UNVERIFIED** (not retrievable from the price file) | Premium SSD v2 $0.138/GiB-month. Backup storage $0.105/GB-month | **UNVERIFIED** |
| Cache | ElastiCache Valkey `cache.m7g.large` $0.153/h | Redis Standard C2 $0.148/h. Managed Redis B0 $0.0726/h | Cache with Redis $0.0194 per GB-hour (up to 10 GB per node) |
| Object storage | $0.025/GB-month (0 to 50 TB), then $0.024, then $0.023 | Hot LRS $0.020275/GB-month (first tier). Zone-redundant price not read | $0.0255/GB-month |
| Kubernetes control plane | EKS $0.10/h | AKS Standard $0.10/h | OKE Enhanced $0.10/h |
| Serverless containers | Fargate ARM $0.04208 per vCPU-h and $0.00464 per GB-h | **UNVERIFIED** | OKE virtual node $0.015/h (different model) |
| VM, 2 vCPU / 8 GB class | EC2 `m7g.large` $0.10/h | D4s v5 (4 vCPU) $0.235/h Linux | Standard E5 $0.03 per OCPU-h plus $0.002 per GB-h |
| Key management | **UNVERIFIED** | Premium HSM key $1.32/month | Key version $0.5334/month |
| Application load balancer | $0.028224/h plus $0.00896 per LCU-hour | **UNVERIFIED** | **UNVERIFIED** |
| NAT gateway | $0.0528/h plus $0.0528 per GB | **UNVERIFIED** | **UNVERIFIED** |
| Logs ingestion and storage | CloudWatch Logs $0.63/GB ingested, $0.033/GB-month | **UNVERIFIED** | Logging storage $0.05/GB-month beyond free |
| Secrets, registry | Secrets Manager $0.40 per secret. ECR $0.10/GB-month | **UNVERIFIED** | **UNVERIFIED** |

Sources: AWS price files `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{AmazonRDS,AmazonS3,AmazonElastiCache,AmazonEKS,AmazonECS,AmazonEC2,AWSELB,AWSSecretsManager,AmazonECR,AmazonCloudWatch,awswaf}/current/me-central-1/index.json`. Azure: `https://prices.azure.com/api/retail/prices` filtered to `armRegionName eq 'uaenorth'`. Oracle: `https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD` (last updated 2026-12-03 per the file) and <https://www.oracle.com/cloud/price-list/>. Oracle states one global price list, so UAE regions are assumed to match: **UNVERIFIED** for these regions.

## 4. UAE certifications and government-hosting hooks

| Provider | Certification found | Source (accessed 2026-12-07) |
| --- | --- | --- |
| AWS | Dubai Electronic Security Centre (DESC) Cloud Service Provider Security Standard, Tier 1 licence. The AWS page says the certification covers the Middle East (UAE) Region. Certificate validity date: **UNVERIFIED** (the figure came from a search summary of the AWS security blog) | <https://aws.amazon.com/compliance/desc_csp_security_standard/> |
| Azure | DESC CSP Security Standard certificate applies to UAE Central (Abu Dhabi) and UAE North (Dubai). Scope: Azure core services, Dynamics 365 core, Office 365 | <https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-uae-desc> |
| OCI | Oracle states OCI is certified under the DESC CSP standard. Only blog pages were found: **UNVERIFIED** against a DESC listing or the OCI compliance console | <https://blogs.oracle.com/cloud-infrastructure/oracle-cloud-achieves-new-desc-csp-security-standard-certification> (blog, not final) |
| Alibaba Cloud | States it has the DESC CSP certification for its data centres in the Dubai Region. Validity dates not stated | <https://www.alibabacloud.com/en/trust-center/desc> (2026-12-23), the provider's own statement |
| Moro Hub | States it offers a DESC-certified cloud with data kept in the UAE. Certificate scope and dates not stated. **UNVERIFIED** (its own statement) | <https://www.morohub.com/en/services/cloud-services/> (2026-12-23) |
| Core42, e&, du, Khazna | Marketed as sovereign or government-ready. No official certificate page read: **UNVERIFIED** | None |

Rules about hosting government or semi-government data:

- **PDPL (Federal Decree-Law No. 45 of 2021).** In force from 2 January 2022. Art. 2(2) leaves out government data and government authorities; Art. 22 allows transfer abroad to countries with adequate protection as approved by the Data Office, and Art. 23 lists exceptions (Arabic text read 2026-12-23; counsel to confirm). No Executive Regulations or adequacy list was found. Design response: keep all data in the UAE, which avoids relying on those articles.
- **DESC pages.** The DESC site has a CSP Security Standard and an Information Security Regulation (ISR) in its Downloads section, available through a request link, and a "Certified Providers" page (<https://www.desc.gov.ae/>, <https://www.desc.gov.ae/regulations/certified-providers/>, accessed 2026-12-07). The page read lists 25 organisations, mostly consultancies and security firms, with expiry dates from 2025 to 2026. It does not name AWS, Azure or Oracle. How that list relates to the provider-published certificates above is **UNVERIFIED**. The ISR text itself was not read.
- **DESC CSP standard (Dubai).** Mandatory for cloud providers serving Dubai government and semi-government entities (<https://www.desc.gov.ae/regulations/certifications/>, read 2026-12-23). The certified-providers page names none of AWS, Microsoft or Alibaba and holds many expired dates: do not use it to rule a host in or out.
- **Abu Dhabi, federal and other emirate rules.** No UAE-wide or Abu Dhabi-wide residency rule for government data was found in the texts read (2026-12-23). The National Cloud Security Policy text is still unread, so this is **UNVERIFIED** as an absence.

## 5. What this table could not settle

1. Per-region **version** of managed PostgreSQL on every provider.
2. S3 Object Lock (or equivalent) **in the UAE region** on every provider. The AWS regional table lists S3 as a service but not the feature.
3. Whether OCI and Azure services we need are in their UAE regions (OCI cells are mostly UNVERIFIED).
4. Any local-provider (Core42, e&) service catalogue and price.
5. Valid-until dates and exact scope of each DESC certificate.
6. AWS KMS price, the WAF web ACL price, and whether SES starts in a sandbox in the region.
7. Valkey and AWS Backup vault lock as **features** in `me-central-1`. Both services are listed, the features are not.

Closed by this revision (2026-12-07): SES, AWS WAF and AWS Backup are listed for `me-central-1` in the regional services table, and the Region is opt-in and disabled by default.

The remaining AWS items become staging steps 4, 5, 8, 10 and 13 in the ADR: the staging stack itself proves what the region offers, using the provider's own API responses.

## 6. Demo targets: Render and Neon

Used by [ADR-0012](../decisions/0012-deployment-targets-and-portability.md) for the demo profile (synthetic data only). All read 2026-12-07.

| Item | Finding | Source |
| --- | --- | --- |
| Render regions | Oregon, Ohio, Virginia, Frankfurt, Singapore. No Middle East region. Nearest: Frankfurt or Singapore, by geography (the page gives no distances) | <https://render.com/docs/regions> |
| Neon regions | AWS: `aws-us-east-1`, `aws-us-east-2`, `aws-us-west-2`, `aws-eu-central-1` (Frankfurt), `aws-eu-west-2` (London), `aws-ap-southeast-1` (Singapore), `aws-ap-southeast-2` (Sydney), `aws-sa-east-1` (Sao Paulo). Azure regions are deprecated for new projects. No Middle East region. The region cannot be changed after project creation | <https://neon.com/docs/introduction/regions> |
| Neon pooled connection | PgBouncer in transaction mode, hostname ending `-pooler`, up to 10,000 client connections. Not supported on pooled: `SET`/`RESET`, `LISTEN`/`NOTIFY`, `WITH HOLD` cursors, SQL-level `PREPARE`, temporary tables, session advisory locks, `LOAD`. Protocol-level prepared statements work. `SET LOCAL` inside a transaction is recommended | <https://neon.com/docs/connect/connection-pooling> |
| Neon direct connection | For schema migrations, `pg_dump`, logical replication, `LISTEN`/`NOTIFY`, session advisory locks, session state, `CREATE INDEX CONCURRENTLY`. Limited by `max_connections` (112 at 0.25 CU, 450 at 1 CU) | same |
| `set_config(..., true)` on the pooler | Not named on the page. It is the function form of `SET LOCAL`. **UNVERIFIED**: prove tenant isolation through the pooler in the demo smoke test | same |
| Neon roles and `BYPASSRLS` | Roles from the console or API join `neon_superuser`, which has `BYPASSRLS` in projects created after 2023-08-15. Roles from SQL `CREATE ROLE` do not join it. Exact `BYPASSRLS` inheritance wording is not explicit: **UNVERIFIED**, check `rolbypassrls` in the smoke test | <https://neon.com/docs/manage/roles> |
| Neon extensions | PostgreSQL 14 to 19. `pgcrypto`, `uuid-ossp`, `citext`, `pg_trgm`, `btree_gist`, `ltree` and `pg_stat_statements` are supported. Our migration `apps/api/drizzle/0000_init.sql` creates no extension and uses core `gen_random_uuid()` | <https://neon.com/docs/extensions/pg-extensions> |
| Render private services and same-origin proxy | Not read. **UNVERIFIED**: confirm at demo set-up that a public proxy service can reach a private API service | <https://render.com/docs/private-services> |
| Render Key Value (Valkey) and version | Not read. **UNVERIFIED** | <https://render.com/docs/key-value> |
| Prices and plan limits | Not collected. No price is used as fact | n/a |

## 7. For the owner's local session to verify

Done on 2026-12-23 by a cloud session: see the [verification 2026-12-23](local-verification-2026-12.md) (Part A.2). Items it marks `blocked` or `not found` are still open.

Automated fetches failed (404 or 403) or returned no useful content for these. Use a real browser:

1. Core42 Sovereign Public Cloud: service catalogue, regions, certifications. Start at <https://www.core42.ai>.
2. e& enterprise cloud and sovereign offers: <https://www.eand.com> (business, cloud).
3. du cloud and data centres: <https://www.du.ae> (business, cloud).
4. Moro Hub: data-centre sites, services, DESC certificate scope. <https://www.morohub.com/>.
5. Khazna: site locations, and whether it sells managed cloud. <https://khaznadatacenters.com/>.
6. Google Cloud: any UAE region, announced or live. <https://cloud.withgoogle.com/region-picker/> and <https://cloud.google.com/about/locations> (Middle East tab).
7. DESC: the CSP Security Standard and ISR text (request link on <https://www.desc.gov.ae/>), and how certified providers are listed.
8. Oracle UAE regions page: <https://www.oracle.com/middle-east/cloud/public-cloud-regions/> returned 403. Also confirm OCI Database with PostgreSQL and Object Storage in `me-dubai-1` and `me-abudhabi-1`.
9. Alibaba Cloud DESC certificate scope: <https://www.alibabacloud.com/trust-center/desc>.
10. Abu Dhabi and federal government cloud and data-residency requirements (parallel work: `docs/security/government-compliance.md`).
