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
- **Immutable, content-addressed storage.** Each uploaded binary is stored once under its SHA-256 hash. A *document* has append-only *versions*, and a new revision never overwrites an old one. Controlled documents add revision codes and status containers (WIP → Shared → Published → Archived).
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
