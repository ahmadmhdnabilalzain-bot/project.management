# 0007. Universal attachments and the document pipeline

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-016 and L-017

## Context

The owner requires attachments everywhere (L-016). The product also hosts
formal controlled documents (drawings and submittals under ISO 19650 status
containers) and evidence for claims and disputes (photos, letters). Later, an
AI assistant must read drawings and BOQs (L-017). Files therefore need one
consistent, secure and processable design rather than per-module uploads.

## Decision

- **One `documents` platform module** owns every file. Domain modules never store files themselves. They reference documents through a polymorphic **attachment link** (`record_type`, `record_id`, `document_version_id`, role such as `photo`, `evidence` or `drawing`).
- **Immutable, content-addressed storage.** Each uploaded binary is stored once under its SHA-256 hash. *(Superseded in part, see Amendment 1: stored once per tenant, never shared across tenants.)* A *document* has append-only *versions*, and a new revision never overwrites an old one. Controlled documents add revision codes and status containers (WIP → Shared → Published → Archived).
- **Upload path:** the client gets a presigned URL, uploads to object storage, and the API confirms. Size and type are validated server-side by content sniffing, not by file extension.
- **Processing pipeline** (async jobs, each idempotent and retryable):
  1. malware scan; files are unusable until clean;
  2. metadata extraction, keeping EXIF location and time for photos and adding a server receipt timestamp;
  3. previews: thumbnails, PDF page rasters, Office-to-PDF conversion;
  4. text extraction plus OCR for Arabic and English, indexed for search (U-02);
  5. drawing-specific extraction, such as title-block fields (later AI-assisted, ADR-0008).
  Every derived artefact keeps provenance (source version, page, region), so later AI answers can cite page and location.
- **Access** follows the parent record's permissions (ADR-0005). Downloads use short-lived signed URLs, and sensitive downloads are logged.
- **Retention and legal hold.** Deletion is soft, followed by purge under tenant retention policy. Records under legal hold (disputes vault) can't be purged.
- **Verification of currency** (U-06): each published drawing revision gets a QR code that resolves to the latest revision's status.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Per-module file columns | Quick to start | Duplicated logic, no shared search, previews or AI pipeline | Doesn't scale to "attachments everywhere" |
| A third-party CDE (for example, linking to Aconex) | Mature | We become dependent on it, and it isn't the "only tool" | Integrate later as an import source |

## Consequences

- **Positive:** every module gets attachments, previews, search and future AI reading for free, and evidence keeps its integrity.
- **Negative:** the pipeline is a significant early build (Phase 3), and storage and processing costs grow with photo volume, so we need lifecycle tiers.
- **Follow-ups:** the platform-core spec (01) defines limits, types and the retention policy. Phase 3 builds the module with malware scanning and previews first.
- **Revisit when:** volume demands a separate processing service or a CDN for previews.

## Amendments

### Amendment 1: no deduplication across tenants (D-16), 2026-12-07

This amendment settles threat-model decision D-16 (`docs/security/threat-model.md` section 6, threat T-18). It supersedes in part one sentence of the Decision above: "Each uploaded binary is stored once under its SHA-256 hash." Storage is no longer shared across tenants.

#### Context

Storing each binary once under its SHA-256 hash means two tenants who upload the same file share one stored object. That opens a **cross-tenant existence oracle**. An attacker uploads a file they already hold. If the system skips the upload, answers faster, or charges no storage, the attacker learns that someone else already stores that exact file. In construction this reveals real facts: that a competitor holds a given tender document, a drawing revision or a signed letter. This class of attack is known as a deduplication side channel (Harnik, Pinkas and Shulman-Peleg, "Side Channels in Cloud Services: Deduplication in Cloud Storage", IEEE Security & Privacy 8(6), 2010, DOI 10.1109/MSP.2010.187; accessed 2026-12-07 through the IEEE record, abstract only).

A second problem sits inside one tenant. Several parties (contractor, consultant, subcontractor) share a tenant, so the same oracle works between parties. A hash-keyed layout also lets one deletion or legal hold affect another record that shares the object.

Storage is S3-compatible with object lock. Encryption keys come through the key-management port, so nothing here depends on a provider. Threat-model decision D-07 gives each tenant its own data key.

#### Decision

**1. Object layout.** The storage key is `tenant/<tenant_id>/<sha256>`. The tenant prefix is part of the key, so the same file in two tenants is two objects and no object is shared across tenants. Every object in a tenant prefix is encrypted with that tenant's data key, wrapped by the environment key through the key-management port (D-07), and the version row stores the key id. Rotation re-wraps the data key and does not re-encrypt objects. Deleting a tenant's data key and its prefix removes the tenant's files for good.

**2. Deduplication inside one tenant is allowed, as a server-side optimisation only.**

- The client always uploads the bytes. There is no "does this hash exist" call, no instant-upload shortcut and no different response when the file is already stored.
- After the malware scan, the server **recomputes the SHA-256 of the uploaded bytes** and only then decides on deduplication. It does not trust the checksum header, because some S3-compatible stores do not verify `x-amz-checksum-sha256`. If the recomputed hash differs from the declared one, the upload is rejected.
- The server then copies the upload to its final key. If `tenant/<tenant_id>/<sha256>` already exists, the server keeps the existing object, adds a version row that points at it, and discards the upload.
- Quota and billing count the logical size of each version, not the physical size. A tenant cannot learn from its meter whether a file was already stored.
- Permissions follow the version and its parent record (ADR-0005 and ADR-0007 above), not the object. Two parties that upload the same file get two versions with their own links and permissions.
- A stored object is purged only when no version row in the tenant references it, and only if it is not under legal hold.

**3. Objects under object lock are not deduplicated.** Published and signed documents, legal-hold evidence and the audit-chain anchors (D-09) are stored under `tenant/<tenant_id>/locked/<version_id>`, one object per version. A lock or a hold on one record can then never block the purge of another, and a record's retention clock never depends on another record's.

**4. The database keeps the plain SHA-256** of every version. The hash in the database and in the audit event is what integrity checks and signatures use (threat T-21, T-38), not the object name.

**5. Key derivation, upload and download rules.**

- **The server derives every object key from the version row.** It never accepts a key, a path or a prefix from the client, in a request body, a header or a query string.
- **Upload keys live inside the tenant prefix:** `tenant/<tenant_id>/uploads/<uuid>`, with a server-generated random id. The presigned upload writes there, with a size range and a content type, and with a required checksum where the store supports it. The post-scan server-side copy produces the final key. A client can never overwrite a live object.
- **Downloads** go through the API, or use a presigned URL with a time to live of **60 seconds or less** (threat T-18 control 3). Every issuance is audited.
- **The signing identity is scoped to the tenant prefix** through the bucket policy or the identity and access policy, where the provider supports it. Where it does not, the server alone derives and checks the key before signing, and an integration test proves a URL for one tenant's key cannot be built from another tenant's request.

**6. Storage fails closed, and the demo cannot claim locks.** Storage is unusable until it is configured and checked: with no storage configured, uploads and downloads fail with an error and do not fall back to local disk or to a shared default. This matches the `DEPLOYMENT_PROFILE` default of `production` (PR #58). A production profile must prove object lock at startup (for example by writing a locked test object) or it refuses to start. The demo profile uses an S3-compatible store without object lock (Cloudflare R2). It stores the objects of decision 3 as ordinary objects, records `locked = false` on the version row, shows no lock indicator, and must never claim the locked-object guarantee, including in exports and audit anchors.

#### Consequences

- **Positive:** the cross-tenant existence oracle is closed by construction. A tenant can be exported or crypto-shredded cleanly. A hold on one record cannot block another. A client can neither choose nor guess another tenant's key.
- **Negative:** storage grows by the amount of content that two or more tenants both upload. Dedup inside one tenant, plus the lock rule, keeps most of the saving that matters. Recomputing the hash adds one read of each upload after the scan.
- **Storage cost.** The extra bytes are not measured. Planning formula: extra cost per month equals duplicated gigabytes across tenants times the price per gigabyte-month. Spec 01 plans for 200 TB at the R1 design point. If 1% of that is duplicated across tenants, that is 2 TB. At an indicative 0.025 USD per gigabyte-month (the AWS UAE list price in the ADR-0009 research, which client providers will differ from), 1% costs about 50 USD a month and 10% costs about 500 USD a month. The pilot measures the real duplication rate, and storage lifecycle tiers (ADR-0007 above) cut the cost further.
- **Follow-ups:** the Phase 3 documents worker builds this layout, the version table (`sha256`, `key_id`, `locked`), the reference check before purge, and tests: tenant A cannot detect tenant B's file by timing, response or meter; the same file twice in one tenant gives one object and two versions; a purge keeps an object that another version still uses; a client-supplied key is ignored or rejected; a store that does not verify the checksum header still ends with the right hash.
- **Revisit when:** measured cross-tenant duplication makes the cost material. The only safe way to reclaim it would be a convergent scheme with a proof of ownership. That needs its own threat model and ADR first.

### Amendment 2: upload keys have their own prefix, 2026-12-22

This supersedes in part the upload-key rule of Amendment 1, decision 5 (`tenant/<tenant_id>/uploads/<uuid>`). Upload keys are `pending/<tenant_id>/<uuid>`, because bucket lifecycle rules match only literal prefixes and so cannot name "the uploads of any tenant". Stored keys stay inside the tenant prefix (`t/<tenant_id>/stored/<uuid>`). The server alone builds both keys, and refuses to sign, read or copy a key that does not name the tenant of its row. Uploads are signed by an identity that may only write under `pending/`, where the provider supports such a policy. From slice 2, where an attachment belongs to a project, both keys name it as well (`pending/<tenant_id>/<project_id>/<uuid>` and `t/<tenant_id>/<project_id>/stored/<uuid>`), so the orphan sweep can read the row that owns a key inside that project's scope.

**Two sweepers, one owner each.** The row sweeper owns rows: it closes abandoned pending uploads, including those whose object the lifecycle rule has already removed, and never deletes an object. The orphan sweep owns objects: it removes those that closed or missing rows leave behind. Before removing the object of a still-pending row, it takes that row's completion lease and closes the row, so it never races a completion. Rows run first, then objects. Both are scheduled by the worker process as two jobs with a lock, each with a metric for its last successful run.

### Status of Amendment 1, 2026-12-23

What Amendment 1 decided stands. This is what is not built yet.

- **Encryption with the tenant's data key (decision 1):** not built, and no slice is planned for it yet. Until then, encryption at rest is the operator's job at the storage provider.
- **Locked copies (decision 3):** not built, so published and signed documents are ordinary objects. Built with the publishing slice.
- **Audit-chain anchors (decision 3):** not built. Built with the scheduled verification of the audit chain.
- **The check at start (decision 6):** not built, so production starts on a bucket with no object lock. Built with P-INSTALL.
- **Link lifetime (decision 5):** a file shown on screen gets 60 seconds at most. Saving and uploading use `ATTACHMENT_URL_TTL_SECONDS`, which allows 10 to 300 and defaults to 300.
- **"Every issuance is audited" (decision 5):** only for some record types so far.

### Status of Amendment 1, 2026-12-23

What Amendment 1 decided stands. This is what is not built yet.

- **Encryption with the tenant's data key (decision 1):** not built, and no slice is planned for it yet. Until then, encryption at rest is the operator's job at the storage provider.
- **Locked copies (decision 3):** not built, so published and signed documents are ordinary objects. Built with the publishing slice.
- **Audit-chain anchors (decision 3):** not built. Built with the scheduled verification of the audit chain.
- **The check at start (decision 6):** not built, so production starts on a bucket with no object lock. Built with P-INSTALL.
- **Link lifetime (decision 5):** a file shown on screen gets 60 seconds at most. Saving and uploading use `ATTACHMENT_URL_TTL_SECONDS`, which allows 10 to 300 and defaults to 300.
- **"Every issuance is audited" (decision 5):** only for some record types so far.
