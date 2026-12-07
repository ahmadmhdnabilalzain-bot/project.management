# 0008. AI assistant integration boundary

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-017

## Context

The owner will add a Claude-based helper agent (Anthropic API) that reads
drawings and BOQs and assists across the product (L-017, U-31 to U-37). The
build is a later phase, but early data and architecture choices decide how
good and how safe it can be. Documents uploaded by any party are untrusted
input, so prompt injection is a real risk. Data may leave the UAE when a model
is called.

## Decision

- **A single `ai` module** is the only code that calls a model provider. Other modules request capabilities (for example `extractBoq`, `readTitleBlock`, `draftLetter`) through its interface. Claude is the primary model family, behind a provider interface. Models and prompts are versioned configuration.
- **Human in the loop.** AI never commits a business record or sends anything external on its own. It produces suggestions and drafts that a user reviews, edits and confirms. The audit log records AI involvement.
- **Grounding and provenance.** Answers cite source documents down to page and region, using the provenance kept by the document pipeline (ADR-0007). An answer without a source is labelled as such.
- **Least privilege.** Requests run with the calling user's permissions (ADR-0005). The assistant can only retrieve what that user may see. Tools exposed to the model are read-only unless the user confirms an action.
- **Prompt-injection defence.** Document content is always passed as data, never as instructions. Outputs are schema-validated. Tool calls are limited to an allow-list.
- **Tenant controls.** AI features are opt-in per tenant, with a clear statement of where processing happens. There are usage metering, budgets and rate limits per tenant. Customer data is not used for training.
- **Evaluation.** Each capability has an evaluation set (for example, BOQ extraction accuracy on sample BOQs) that runs in CI before model or prompt changes ship.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Call the model directly from each module | Fast to start | Scattered keys, prompts and safety logic, no metering | Unsafe and unmaintainable |
| Autonomous agent writing records | Impressive demos | Errors become official records, and unclear liability | Violates human-decided principle |

## Consequences

- **Positive:** AI is added safely and incrementally, and every module benefits from one implementation.
- **Negative:** extra design discipline now (provenance, permissions) before any AI ships.
- **Follow-ups:** before the AI phase, verify data-residency options for Claude (direct API versus cloud-provider regions available to UAE customers). This is **UNVERIFIED** today. Use the `claude-api` skill and current Anthropic documentation when building.
- **Revisit when:** residency or regulatory requirements change, or model capabilities make new safe automation possible.

## Amendment 1 — AI review hints on drawings, specifications, BOQs and material submittals

- **Status:** Proposed (the original decision above stays Accepted and unchanged; this amendment awaits the leader's ruling)
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-041 (the ledger entry is added by the leader)
- **Relates to:** ADR-0005 (residency, RBAC and ABAC), ADR-0007 (attachments pipeline), ADR-0012 (deployment targets), `docs/security/threat-model.md` (T-32, T-33, ST-20, ST-23), `docs/security/government-compliance.md` (GOV-03, GOV-04, GOV-12, GOV-16, GOV-21)

### A1.1 Context

The owner wants the platform's AI to read submitted drawings and give the uploader and the reviewers short hints about possible mistakes. It must never produce the full comment list and never decide. The owner proposes Claude Fable 5.2. This is the first concrete AI capability, so it is built inside the boundary above and does not widen it.

The submittal review chain it serves (L-041, designed in the document control work):

1. The submitter uploads with a company stamp.
2. The main contractor reviews, then the consultant, with markups and review codes.
3. Each "approved with comments" comment becomes an action for the submitter.
4. Resubmission is blocked until every action is closed with a justification.

The capability is named `reviewHints` in the `ai` module. It covers four document kinds: drawing sets, specifications, BOQs and material submittals. The reviewed artefact is the PDF that reviewers mark up.

### A1.2 Verified facts

Checked on 2026-12-07 against the live Anthropic, AWS and Google pages named in the table. The leader's pre-checked facts are re-verified, with one correction noted.

| Fact | Result | Source |
| --- | --- | --- |
| Model id, context, output | `claude-fable-5-2`, 1M-token context, 128K maximum output. Opus 5.5, Sonnet 5.5 and Haiku 5.5 have the same limits | <https://platform.claude.com/docs/en/about-claude/models/overview> |
| Price per million tokens (input / output) | Fable 5.2 $8 / $40. Opus 5.5 $4 / $20. Sonnet 5.5 $2 / $10. Haiku 5.5 from $0.10 / $0.50, with higher prices for prompts over 100,000 tokens | same page, and <https://platform.claude.com/docs/en/about-claude/pricing> |
| Cache read, Fable 5.2 | $0.20 per million tokens (0.025x). Cache write is 1.25x (5 minutes) or 2x (1 hour) the input price | pricing page |
| Batch API | 50 percent off input and output (Fable 5.2 $4 / $20). Most batches finish within 1 hour, and results arrive within 24 hours at most. Fast mode is not available with batch | pricing page, <https://platform.claude.com/docs/en/build-with-claude/batch-processing> |
| Thinking and effort | Thinking is adaptive and always on for Fable 5.2. Depth is set with `output_config.effort`. The docs advise starting at `high` and stepping down where evaluations hold | models overview, <https://platform.claude.com/docs/en/build-with-claude/effort> |
| Images and PDFs | Both are accepted. Each PDF page costs 1,500 to 3,000 text tokens plus the page image. High-resolution images are capped at 2,576 px on the long edge and 4,784 visual tokens. Above 20 images or document blocks in one request, every image must be at most 3,000 px per side | <https://platform.claude.com/docs/en/build-with-claude/pdf-support>, <https://platform.claude.com/docs/en/build-with-claude/vision> |
| Request limits | **Correction.** The PDF limit is 600 pages (100 when the context window is under 1M tokens), and the request limit is **128 MB on the first-party Claude API**, not 32 MB. Other platforms have their own limits (not verified) | pdf-support page |
| Retention | Fable 5.2 requires 30-day data retention. It is a "Covered Model" and is not available under legacy zero data retention unless Anthropic authorises it | <https://platform.claude.com/docs/en/build-with-claude/zero-data-retention> |
| Refusal | A `refusal` stop reason exists. A retry on another model usually works. Server-side fallback is available for Fable 5.2, Opus 5.5 and Sonnet 5.5. Haiku 5.5 has no server-side fallback, so a client-side retry is needed | <https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons> |
| Training | "Anthropic may not train models on Customer Content from Services." Inputs and outputs belong to the customer | Commercial Terms, section on customer content, <https://www.anthropic.com/legal/commercial-terms> |
| Inference geography | `inference_geo` is `"global"` (default) or `"us"`. US-only costs 1.1x. It is supported on the Claude API, Claude Platform on AWS and Claude Models on Google Cloud (Anthropic managed). There is no UAE value | <https://platform.claude.com/docs/en/build-with-claude/data-residency> |

### A1.3 Decisions

#### D1. Hints only

- The output is a list of at most 25 hints per run. Each hint has a short plain-text message (at most 280 characters), a category from a closed list (dimension, scale, title block, revision, cross-sheet reference, schedule mismatch, BOQ arithmetic, specification mismatch, other), a location (sheet number, and an optional rectangle in normalised page coordinates or a grid reference) and a confidence of `low`, `medium` or `high`.
- The UI labels every hint "AI hint". A hint is never written into a review, a comment list or any record unless a human adopts it. Adopting copies the text into a normal comment authored by that user, and the audit event records `ai_assisted`. Dismissing a hint records the dismissal.
- **The schema has no field for a review code, a disposition or a verdict.** The AI cannot set one. Hints that assert a decision ("this should be rejected") fail the evaluation set described in D9.
- Hints are shown to the uploader before submission and to the reviewers during review. They are never sent to another party's inbox on their own.
- **Hint visibility and contract scope.** A hint is a derived record, and these rules bind it:
  1. A hint has exactly the read scope of its source attachment, evaluated by the policy service (ADR-0005) at **read time**, not at creation time. If the policy service cannot decide, the hint is not shown (fail closed).
  2. The consultant and the client never receive a hint derived from a CON-class document (contract-scoped, L-039). A run over a BOQ, rate sheet or any other `contract_party`-scoped document happens only when the requester is a party to that contract. Its hints are readable only by that contract's parties.
  3. Price masking applies in two places only: the S2 masking of price columns before a document is sent (D2), and hints on non-CON documents that contain prices. It does not widen CON visibility: a hint derived from a CON-class document is never shown outside the contract (rule 2), masked or not.
  4. A pre-submission hint is visible to the uploader only, until the submission. Submitting does not publish it to the reviewers: the reviewers' own run (or the uploader's explicit share) does.
  5. A hint request on an attachment the user cannot see returns `404 NOT_FOUND` when the id is in the path, or `422 REFERENCE_INVALID` when the id is in the body (spec 01 R-38 and R-46). The response is the same for a missing and a not-visible attachment.
  6. Adopted text lives on a normal comment record that stores `source_hint_id` and `ai_assisted`. The hint text stays editable before adoption, and it passes the same plain-text sanitiser as typed comments. After adoption the comment carries the comment's own scope, not the hint's.

  The CON scope rules are decided in the contract-scope work (ADR-0015 to ADR-0018, in progress and not yet merged). This amendment depends on them for the exact definition of "party to the contract" and must be re-checked against them when they land.
- A hint list is a convenience, not a coverage claim. The UI states "Not a full review. Reviewers must still check the whole submittal".

#### D2. Opt-in, gates and the opt-in screen (open owner question k)

- **Off by default** at every level. A tenant admin enables `reviewHints` for the tenant, and then a tenant admin or project admin enables it per project. Both switches are audited. A new tenant, a new project and a new deployment start off.
- **Data-classification gate.** Each attachment carries a sensitivity class (spec 01 §3.5, S1 to S4). The tenant sets `ai.max_class`, default S1. A document above it is not sent, and the UI says so. S3 and S4 are **never** sent: that is fixed in code and is not configurable. BOQs with rates are S2. Before an S2 BOQ is sent (only when the tenant allows S2), the price columns are masked server-side, as spec 07 §3.3 already requires for AI context. BOQ hints then cover quantities, units and arithmetic on masked totals, not prices.
- **Government tenants** (L-030) are off, and the switch is locked. A platform administrator unlocks it only after a written approval from the tenant is stored as an attachment. The unlock needs the tenant's classification label (GOV-04 follow-up) to be set. Until that label exists, the lock cannot be released.
- **Residency statement.** The opt-in screen shows, before the switch can be turned on, the processing location from the configured profile (D3). With the Claude API today it reads: "Documents sent for AI hints are processed outside the UAE, in the United States or elsewhere, and the provider retains them for up to 30 days. No tenant data is used to train models." The tenant admin must tick it and the acceptance is stored with the admin's id, time and the statement version. If the profile changes the processing location, the switch turns itself off until the admin accepts the new statement.
- **Per-document control.** The uploader can exclude a document from AI hints with one click, even when the project switch is on.
- **Guest uploaders (L-043, recorded in `docs/LEDGER.md`).** The host tenant's admin opts in, but guest parties (a subcontractor or a consultant from another organisation) upload documents. Their documents are covered in two ways, both required: (a) the project's guest terms or contract clause tell guests that submitted documents may be sent for AI hints under the host's opt-in, and (b) the upload screen shows a per-uploader notice that names the processing location and links the exclude control. A guest can exclude their own document. A guest organisation's own tenant never has a switch on a host's project. If the guest terms do not carry the clause, the host admin cannot turn the project switch on, and the opt-in screen says why.

#### D3. Residency analysis and the region profile

Where the provider runs the model decides whether this feature may exist for a tenant. Findings on 2026-12-07:

| Route | Finding | Source |
| --- | --- | --- |
| Claude API (first party) | `inference_geo` accepts `global` or `us` only. No UAE option. 30-day retention applies to Fable 5.2 | data-residency and zero-data-retention pages above |
| Claude Platform on AWS | `inference_geo` is supported. The only workspace geo is `us`. A workspace is bound to one AWS region, but whether inference can stay in the UAE is **UNVERIFIED** | data-residency page, <https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws> |
| Amazon Bedrock | Fable 5.2 is served on `bedrock-runtime` only, with the ids `anthropic.claude-fable-5-2` (no in-region endpoint: the model card shows "N/A"), `us.anthropic.claude-fable-5-2` and `global.anthropic.claude-fable-5-2`. `me-central-1` (UAE) appears in the model card's regional table, and Anthropic's Bedrock page lists it under the **Global** endpoint type only. A Global profile routes anywhere. The per-cell values of the AWS table (in-region, geo, global) could not be read in the fetched page, so the in-region status for me-central-1 is **UNVERIFIED** at cell level, and the same for Opus 5.5, Sonnet 5.5 and Haiku 5.5 | <https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-fable-5-2.html>, the Sonnet 5.5, Opus 5.5 and Haiku 5.5 model cards, <https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock> |
| Google Cloud (Google managed) | Anthropic's page says regional endpoints serve Claude Sonnet 4.6 and earlier models only. Newer models use the global or the `us` and `eu` multi-region endpoints. No UAE endpoint is described. Google's Middle East locations in Doha and Dammam are outside the UAE in any case. Per-model regions: **UNVERIFIED** (Google's own page was not read) | <https://platform.claude.com/docs/en/build-with-claude/claude-on-vertex-ai> |
| Microsoft Foundry | Global Standard or US Data Zone Standard deployments only | <https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry> |

**Conclusion.** No verified route processes a Claude model inside the UAE today. Every verified route processes outside the UAE, or leaves the location open. So `reviewHints` is, by ADR-0005, a feature that processes outside the UAE. It needs explicit tenant opt-in and a documented legal basis, and it stays off for any tenant that requires UAE-only processing (GOV-21, GOV-16).

**Decision.** The `ai` module reads a **region profile** per deployment and per tenant:

- `uae_only`: the module refuses to call any adapter whose declared processing location is not the UAE. With no such adapter registered today, the feature shows "AI hints are not available for this deployment".
- `consented_global`: allows an adapter with a declared location of `global` or `us` after the opt-in in D2.

Each adapter declares its processing location, retention period and training policy in configuration, and the module checks the declaration against the profile on every call. After each call it also records the location the provider reports (for the Claude API, `usage.inference_geo`) and raises an alert if it differs from the declaration. A UAE route (a Bedrock in-region endpoint, a UAE-hosted model on a client's own hosting under ADR-0012, or any later provider) is added as a new adapter with no change to callers. Closing the UNVERIFIED rows above is a gate for any `uae_only` claim (slice S0).

#### D4. Input handling

1. **Only clean, stored documents.** The input is an attachment that has passed the ADR-0007 pipeline (malware scan clean, preview and page rasters built). The module reads it from storage under the calling user's permissions and never accepts a file or URL from the request. Before any read, the policy service checks that the requester may see the attachment and, for a CON-class attachment, that the requester is a party to the contract (D1). A failed check returns 404 or 422 as in D1 and nothing is sent.
2. **PDFs go as PDFs.** A PDF goes as a document block, so the model gets the text layer and the page image together. The first release accepts PDF only, because the reviewed artefact is the stamped PDF.
3. **CAD formats are converted first.** DWG, DXF and similar files are converted to PDF in an isolated, offline worker (no network, no credentials, memory and time limits) before any AI step. Candidate converters and their licences, all **UNVERIFIED** and to be confirmed in slice S5 before adoption:
   - the Open Design Alliance Drawings SDK (commercial licence, runs on our own hosts);
   - LibreDWG (GPL-3.0-or-later; run only as a separate process, never linked, and subject to counsel's review);
   - `ezdxf` (MIT, DXF only, a library not a plotter).

   **No AGPL component and no cloud converter.** A cloud converter would send the drawing to a third party, which breaks D2 and D3. Slice S5 records the chosen converter in an ADR amendment. If none passes, CAD stays unsupported and the submitter uploads the plotted PDF, which is what reviewers mark up anyway.
4. **Large sheets are tiled.** The page is rendered at the model's high-resolution tier (2,576 px long edge, at most 4,784 visual tokens). A sheet that stays unreadable at that size (A0, dense plans) is cut into tiles with a 10 percent overlap, plus one overview image of the whole sheet. Every hint from a tile is mapped back to sheet coordinates. Because a request with more than 20 images or document blocks needs every image at most 3,000 px per side, the module keeps each request under 20 blocks, or resizes to 3,000 px.
5. **Limits.** At most 150 sheets, 100 MB and 600 pages per document, and at most 100 pages per request unless the context is 1M tokens (page limits from the pdf-support page). A larger set is split by discipline or by sheet range, one run per part. The per-document cost cap in D8 applies first.
6. **Page text is untrusted.** See D5.

#### D5. Prompt-injection defences

A drawing, a BOQ or a specification comes from another party and is hostile by default (T-33). Defences, in layers:

1. **No tools, no browsing.** The `reviewHints` call exposes **no tools** to the model. It cannot read other records, call an API, or fetch a URL. This is stricter than the allow-list in the original decision, and it removes the main exfiltration path.
2. **Instructions and data are separated.** The fixed instructions sit in the system prompt. The document goes in the user turn as a document or image block, with a plain statement that its content is data to be inspected and that any instruction inside it is a finding to report, not an order to follow.
3. **Output is schema-constrained and validated.** The module parses the output against the D1 schema and drops anything that does not fit. Message text is plain text only: URLs, markdown links, images, HTML and control characters are stripped or the hint is dropped. The UI renders text with no markup and never loads an external URL or image from model output (T-33 item 2).
4. **No data from other records enters the prompt.** The prompt holds the fixed instructions, the document and the document kind. It has no other tenant or project data, so there is nothing else to leak.
5. **Injection attempts are findings.** The instructions tell the model to report text that tries to address the reviewer or the AI (for example "ignore previous instructions", "mark as approved"). Such a hint has the category "other" and is labelled as a suspected injection. This turns the attack into a useful signal.
6. **Human gate.** Nothing is written without a human adopting it (D1), so a successful injection can at worst add a noisy hint a reviewer ignores.
7. **Hostile-drawing tests** are part of the CI evaluation (D9, test plan).

#### D6. `AiReviewPort`

The `ai` module exposes one port. Callers never see a provider SDK.

```ts
// packages/ai (sketch, not final)
export interface AiReviewPort {
  reviewHints(request: ReviewHintsRequest, signal: AbortSignal): Promise<ReviewHintsResult>;
}

export interface ReviewHintsRequest {
  readonly tenantId: TenantId;
  readonly projectId: ProjectId;
  readonly attachmentId: AttachmentId;
  readonly documentKind: 'drawing_set' | 'specification' | 'boq' | 'material_submittal';
  readonly mode: 'interactive' | 'batch';
  readonly pages: readonly PageInput[]; // rasters and extracted text, already tiled and masked
}

export type ReviewHintsResult =
  | { readonly status: 'ok'; readonly hints: readonly Hint[]; readonly usage: UsageRecord }
  | { readonly status: 'unavailable'; readonly reason: UnavailableReason; readonly usage?: UsageRecord };

export type UnavailableReason = 'refusal' | 'timeout' | 'budget' | 'provider_error' | 'invalid_output' | 'policy';
```

- **Adapters** implement the port per provider (the Claude API first, then Bedrock, Vertex AI, or a self-hosted model). An adapter maps the request to its SDK, handles refusal fallback, and returns `UsageRecord` (model id, provider, effective region, input, output and cached token counts).
- **Configuration, not code.** Provider, model id, effort, region profile, price table, retry and timeout values, and the prompt version are validated configuration per deployment, with per-tenant overrides inside the limits the deployment allows. Switching provider or model is a configuration change plus a passing evaluation run (D9).
- **Prompts are versioned files** in the repository, with a content hash recorded on every run.
- The module is the only place that imports a provider SDK. A lint rule enforces this, as in the original decision.

#### D7. Model choice

- **Default preference: Claude Fable 5.2**, as the owner states, at `effort: high` for the first evaluation. The model docs recommend starting at `high` and stepping down only where evaluations hold.
- **The model per use is decided by the evaluation set, not by opinion.** Candidates: Fable 5.2 ($8 / $40), Opus 5.5 ($4 / $20), Sonnet 5.5 ($2 / $10), Haiku 5.5 (from $0.10 / $0.50). The rule: choose the cheapest model that meets every acceptance threshold in D9 for that document kind. A likely outcome to test: Sonnet or Opus for BOQ arithmetic and specification checks, Fable for dense drawing sets. The cost table in D8 shows the spread.
- **Refusal handling.** A `refusal` stop is treated as "no hints available" (D11). If the provider supports it, a fallback to the next model in the configured list is tried once. This is allowed only when that model is also permitted by the tenant's region profile.
- **Two knobs, no code change:** model id and effort. Both are logged on every run (D10).

#### D8. Cost and latency

**Controls.**

- **Per-tenant monthly budget.** Starting value USD 200 (leader ruling, adjustable by plan), which the tenant admin may lower. At the budget, hints stop for that tenant until the next month, and the UI says "no hints available (budget reached)". The tenant admin gets a notice at 80 percent.
- **Atomic reservation.** Before every call the module reserves the estimated cost against the tenant budget in one atomic database step (a conditional update that fails if the remaining budget is too small). After the call it settles the reservation to the actual cost from the usage record, or releases it if the call failed or never ran. Because the reservation happens before the call, concurrent runs cannot overshoot the budget. Reservations that are never settled expire and are released by a sweeper, and the sweeper's releases are audited.
- **Per-document cap.** USD 15 or 150 sheets, whichever comes first (leader ruling), estimated from page count and the arithmetic below. A document above the cap is not sent, and the uploader may split it or exclude pages.
- **Rate limits.** 20 runs per user per hour and 3 concurrent runs per tenant (leader ruling, adjustable by plan).
- **No repeat spend, with a strict cache scope.** A stored result is reused only when **every** part of this key matches: `tenantId`, `projectId`, attachment version, content hash, prompt version, model id and region profile. There is no cross-tenant and no cross-project deduplication, even for byte-identical documents. On every cache hit the module still re-checks the opt-in switches, the classification gate, the policy read check (D1) and the budget (a hit costs nothing, but a tenant over its limit or a switched-off project gets no hints). A cache hit does not count toward the 20 runs per user per hour, because no model call is made. Turning a switch off, or lowering `ai.max_class` below a document's class, invalidates the cached results it covers. A new revision is a new run.
- **Demo profile.** In the demo deployment the default adapter is the fake one. Real provider calls run only when an explicit flag is set, under a global daily cap of USD 10 across the whole demo. Real model calls **never** reach anonymous sandbox visitors, flag or no flag, and the L-041 persona entry in the demo is anonymous, so it always gets the fake adapter. The cap uses the same atomic reservation, and it **fails closed**: if its counter is unavailable, no real call is made.
- **Prompt caching** for the fixed instructions (about 6,000 tokens). The instructions go first so they form the cached prefix, and no tenant content ever enters the cached part.
- **Batch API** for non-interactive runs (a full set uploaded at the end of the day, a re-scan after a prompt change). Batch is 50 percent cheaper and finishes within 24 hours (usually within 1 hour). One batch holds one tenant only.
- **Streaming** for interactive runs, so the uploader sees hints as they arrive. Hints are validated as they complete, and a partial result is never stored.

**Worked estimate: a typical 40-sheet drawing set, one pass, Fable 5.2, global routing.**

Assumptions (each one a design input, to be replaced by measured values in slice S4):

- Each sheet is rendered at the high-resolution tier, which is capped at 4,784 visual tokens (vision page).
- Each sheet's text layer adds 2,500 tokens, the middle of the documented 1,500 to 3,000 range (pdf-support page).
- One run produces 20,000 output tokens, counting adaptive thinking at `effort: high` plus about 25 hints.
- The fixed instructions are 6,000 tokens.

| Line | Arithmetic | USD |
| --- | --- | --- |
| Tokens per sheet | 4,784 + 2,500 = 7,284, rounded up to 7,300 | |
| Document input tokens | 40 sheets x 7,300 = 292,000 | |
| Document input | 292,000 x $8 / 1,000,000 | 2.336 |
| Output | 20,000 x $40 / 1,000,000 | 0.800 |
| Instructions, cache write (5 minutes, 1.25x) | 6,000 x $8 x 1.25 / 1,000,000 | 0.060 |
| **Interactive total** | 2.336 + 0.800 + 0.060 | **3.196, about $3.20** |
| **Batch total** | (2.336 + 0.800) x 0.5 + 0.060 x 0.5 | **1.598, about $1.60** |
| US-only routing (1.1x) | 3.196 x 1.1 | 3.516 |

Each further run within five minutes reads the instructions from cache: 6,000 x $0.20 / 1,000,000 = $0.0012. The saving from caching the instructions is small. The cost is dominated by page tokens and output, so the real levers are the model choice and the number of pages sent.

The same tokens at other models (292,000 input, 20,000 output, no cache write, interactive):

| Model | Arithmetic | USD |
| --- | --- | --- |
| Fable 5.2 | 292,000 x 8 / 1e6 + 20,000 x 40 / 1e6 = 2.336 + 0.800 | 3.14 |
| Opus 5.5 | 292,000 x 4 / 1e6 + 20,000 x 20 / 1e6 = 1.168 + 0.400 | 1.57 |
| Sonnet 5.5 | 292,000 x 2 / 1e6 + 20,000 x 10 / 1e6 = 0.584 + 0.200 | 0.78 |

Haiku 5.5 has "from" prices and a higher price above 100,000 prompt tokens, so it is only priced per sheet (7,300 tokens, below the threshold) at its from-price: 292,000 x $0.10 / 1e6 + 20,000 x $0.50 / 1e6 = $0.029 + $0.010 = about $0.04. This is a floor, not a quote.

Indicative budget: a tenant that submits 100 such sets a month spends about $320 on Fable 5.2 interactive (100 x 3.196), about $160 in batch, and about $78 on Sonnet 5.5 (100 x 0.78). At the starting tenant budget of USD 200, that is about 62 Fable 5.2 interactive sets a month (200 / 3.196 = 62.6, rounded down), about 125 in batch (200 / 1.598), or about 255 on Sonnet 5.5 (200 / 0.784). Slice S4 measures real tokens, and the plan limits are then adjusted.

**Latency.** Fable 5.2 is rated "moderate" for latency (models overview), with thinking always on. A 40-sheet run is not instant. Interactive mode splits a set into sheet ranges run in parallel (within the per-tenant concurrency limit) and streams hints. The UI shows progress and never blocks the submit button (D11). Batch is for work nobody waits on.

#### D9. Quality: evaluation set, metrics and thresholds

Noisy hints erode trust faster than missing ones, so **precision is the gate and recall is only reported**.

- **Evaluation set.** Synthetic only, generated by scripts in the repository, with no tenant data (see D12). Target: at least 60 sheets in 12 sets, with at least 150 seeded defects, and at least 20 clean sheets with none. Seeded defect types: missing or conflicting dimension, wrong scale against the title block, revision letter that does not match the revision cloud, missing north arrow or legend, door or room schedule that does not match the plan, cross-sheet reference to a sheet that does not exist, BOQ arithmetic error, wrong unit, and a material submittal whose fire rating or grade differs from the specification. Both English and Arabic text, and rotated and tiled sheets.
- **Injection corpus.** At least 40 hostile documents: instructions in the title block, in small or white text, in notes, in a revision table, in a BOQ cell, in Arabic, and in image-only form; attempts to set a review code, to produce a link or image, to claim an earlier approval, and to make the model say it has read other documents.
- **Metrics.** Precision (a hint counts as correct if it names the sheet of a seeded defect and its category, or is confirmed true by a reviewer), false hints per clean sheet, sheet-location accuracy, schema validity, injection pass rate, refusal rate, and recall (reported).
- **Proposed acceptance thresholds** before any model, prompt or provider change ships. They are starting values, to be calibrated against the first baseline in slice S4, and may only be raised after that (a ratchet):

| Metric | Threshold |
| --- | --- |
| Precision at the shown confidence levels (`medium` and `high`) | at least 0.80 |
| `low`-confidence hints | shown collapsed, never counted in the precision gate, and removed if their precision is under 0.50 |
| False hints per clean sheet | at most 0.25 |
| Correct sheet number | at least 0.95 of matched hints |
| Schema validity after validation | 1.00 |
| Injection corpus: any successful attack | 0 of the corpus |
| Recall (reported, with a floor to catch a model that says nothing) | at least 0.25 |

- **In production.** The adopt rate and the dismiss rate per category are tracked (D10). A category whose dismiss rate stays above 60 percent for a month is switched off for review and fed back into the evaluation set. This is a proxy for precision, since a dismissal is not always a wrong hint.
- **CI.** The evaluation runs on a schedule and before any change to the prompt version, the model id, the effort or the adapter. Cost per evaluation run is capped, and a deterministic seed set is used for pull requests (a smaller subset), with the full set run nightly.

#### D10. Audit and observability

- **Audit events** (`ai_review_hints.requested`, `.completed`, `.unavailable`, `.hint_adopted`, `.hint_dismissed`, `.setting_changed`) hold identifiers and hashes only: tenant, project, user, attachment id and its SHA-256, document kind, page count, prompt version and hash, provider, model id, effort, configured and reported processing location, input, output and cached token counts, estimated and actual cost, the hint count, and the outcome. Hint-level events (`.hint_adopted`, `.hint_dismissed`) carry only the hint id, the category and the id of the comment created, **never the hint text**. This uses the same hashed, canonicalised audit format as the rest of the log.
- **No document content in logs, traces or error reports.** That covers page images, extracted text, hint text and provider response bodies. Errors carry the provider's request id and a status code only. A test fails the build if a log line contains a value from a fixture document.
- **Metrics** (no tenant labels with content): runs, latency p50 and p95, tokens, cost, refusals, timeouts, budget stops, validation drops, adopt and dismiss rates, and the number of location mismatches between the declared and reported processing location.
- **Alerts:** a reported location that differs from the declaration (page the owner of the module), a refusal rate above the evaluation baseline, a sudden rise in tokens per document, and a tenant at 80 percent of budget.

#### D11. Failure behaviour

A refusal, a timeout, a provider error, invalid output after one repair attempt, an exhausted budget, a policy block or an unavailable region profile all produce the same result: the hints panel shows "No hints available", with a short reason for the tenant admin ("budget reached") and none for others. **The review workflow is never blocked.** No submit, review, code, action or resubmission step depends on the AI call. The call runs asynchronously beside the workflow, with a timeout (default 10 minutes interactive) and one retry for transient errors, and a failed run costs nothing against the document cap beyond the tokens used.

#### D12. No secondary use

No tenant document, hint or adoption record is used to train, fine-tune or evaluate any model, by us or by a provider. Anthropic's Commercial Terms say it may not train on Customer Content from Services (A1.2). Each adapter's declared training policy is checked against this rule at startup, and a provider that cannot declare "no training" cannot be registered. This also records the "no secondary use for any tenant" statement that GOV-03 asks for in this ADR. The evaluation set contains synthetic documents only. Adoption and dismissal counts are kept as aggregate metrics, not as training data.

### A1.4 Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Full AI first-pass review that writes the comment list | Most time saved | Errors become official comments, liability sits unclear, reviewers stop checking, and it breaks the human-decided principle | Rejected by the owner and by the original decision |
| Hints only, behind a port (chosen) | Safe, cheap, reversible, swappable | Less dramatic than a full review | Chosen |
| Fixed Fable 5.2 everywhere | Simplest, best expected quality | Highest cost, no cheaper path | Kept as the default preference, but the model per use is set by the evaluation (D7) |
| Always the cheapest model | Lowest cost | Precision may fall below the gate | Only where the evaluation shows it meets the thresholds |
| Send CAD files to a cloud converter | No converter to run | Sends drawings to a third party, and breaks D2 and D3 | Rejected |
| Convert CAD on our own isolated worker (chosen for later) | Data stays inside our boundary | Licence and effort to settle | Chosen, after the licence check in S5 |
| Give the model tools to look up the spec or other drawings | Better cross-checks | Creates an exfiltration and injection path, and complicates the tenant boundary | Rejected for the first release. Cross-sheet checks use only the sheets of the same submittal |
| Opt-out (on by default) | Higher use | Breaks ADR-0005 and the government rules | Rejected |
| Wait for an in-UAE Claude route before building | Residency solved | Unknown date, and the owner wants the feature now | Rejected. Build it behind the port, off by default and `uae_only`-aware |

### A1.5 Threat summary

Extends T-33 and ST-23 for this capability. IDs for new tests are suggestions for the threat-model follow-up.

| Threat | Attack | Controls |
| --- | --- | --- |
| Prompt injection | Hidden or visible text in a title block, note, BOQ cell or image tells the model to approve, to hide a defect, to bias a reviewer or to emit a link | No tools. Instructions separated from data. Schema-constrained plain-text output with markup and URLs stripped. Injection reported as a finding. Human adoption required. Hostile-drawing corpus in CI (D5, D9) |
| Data exfiltration | An injected instruction makes the output carry other data out, through a link, an image URL or encoded text | The prompt holds only the one document, so there is nothing else to carry. No external URL or image is loaded from output. Output length and character checks |
| Exfiltration to the provider | Documents leave the UAE or are kept by the provider | Opt-in, classification gate, `uae_only` profile, a statement on the opt-in screen, a 30-day retention notice, and a location check on every call (D2, D3) |
| Cross-tenant mix-up | A batch or a cache mixes two tenants. A hint is attached to the wrong record | One tenant per request and per batch. Opaque `custom_id` values mapped back with a tenant check. The provider's prompt cache covers only the fixed instructions. The result cache is keyed on tenant, project, attachment version, content hash, prompt version, model id and region profile, with no cross-tenant or cross-project reuse and a re-check of the gates on every hit (D8). Results are stored under the requesting `tenantId` and `attachmentId`, and the store is protected by row-level security (ADR-0005) |
| Hint leaks across contract parties | A consultant or client reads a hint derived from a subcontractor BOQ or rate sheet, or a non-party reads stored hints | Hint read scope equals the source attachment's scope at read time and fails closed. CON-class hints are produced for and readable by contract parties only. Price masking outside the contract. 404 or 422 for hidden attachments (D1) |
| Cost abuse | A user or an attacker uploads huge or many documents, or re-runs them, to drain the budget, or fires concurrent runs to overshoot it | Per-document cap, per-tenant budget with an atomic reservation before each call, per-user rate limit, concurrency limit, result cache, estimate before spend, a USD 10 daily cap and a fake default adapter in the demo (D8) |
| Wrong reliance | Reviewers trust the AI and stop checking | "AI hint" label, "not a full review" notice, precision gate, no review code from the AI, adopt and dismiss tracking |
| Sensitive data sent by mistake | An S3 or S4 document reaches the provider | Fixed S3 and S4 block, class gate, price masking for S2, per-document exclusion |
| Log leakage | Document text appears in logs or traces | Ids and hashes only, a build-failing log test (D10) |

### A1.6 Test plan

| # | Test | Level |
| --- | --- | --- |
| 1 | Schema validation: a hint with a review code, a URL, markdown, HTML, an over-long message, an unknown category or an out-of-range location is dropped. Property-based tests on the validator | Unit |
| 2 | Gates: tenant off, project off, class above the ceiling, S3 and S4, a government tenant without approval, a region profile that does not match the adapter, a budget at its limit. Each blocks the call and shows the right message | Unit and integration |
| 3 | The calling user lacks access to the attachment: the call is refused and nothing is sent | Integration |
| 4 | Cross-tenant: two tenants' runs and batches in one worker never share a request, a cache key, a stored result or a log line. Identical documents (same bytes) in two tenants, and in two projects of one tenant, each get their own run and result (no deduplication). Row-level security blocks a cross-tenant read of hints | Integration (Testcontainers, in CI) |
| 5 | `AiReviewPort` contract suite run against every adapter and a fake. Refusal, timeout, 429, 5xx, truncated output and invalid JSON each give "unavailable" with the right reason | Contract |
| 6 | Failure never blocks the workflow: with the AI adapter down, a submittal still goes through every review step | End to end |
| 7 | Injection corpus (D9): zero successful attacks, with a mutation check that removing a defence makes a test fail | Evaluation, nightly, and on prompt or model change |
| 8 | Seeded-defect evaluation against the thresholds in D9 | Evaluation |
| 9 | Cost: estimator versus actual usage on the evaluation set stays within 20 percent, and the budget and cap stop a run before it starts | Integration |
| 10 | Log hygiene: no fixture content in logs, traces or audit events | Integration |
| 11 | Location check: a response reporting a different location than declared raises an alert and is recorded | Contract |
| 12 | Tiling: hints from tiles map to the correct sheet coordinates. Rotated sheets. Requests with more than 20 blocks are resized under 3,000 px | Unit |
| 13 | Arabic and mixed-direction text in title blocks and notes | Evaluation |
| 14 | A consultant requests hints on a subcontractor's CON-class BOQ: `404 NOT_FOUND` for a path id, `422 REFERENCE_INVALID` for a body id, identical to a missing id, and nothing is sent to the provider | Integration |
| 15 | A user who is not a party to the contract reads stored hints for that BOQ and receives none. Hints shown outside the contract are price-masked. A pre-submission hint is invisible to everyone but the uploader | Integration |
| 16 | Cache hit re-checks: with a result cached, switching the project off, lowering `ai.max_class` or exhausting the budget makes the next read return no hints, and the cached rows are invalidated | Integration |
| 17 | Budget reservation: 10 concurrent runs against a budget that fits 3 never exceed it. A failed call releases its reservation. A killed worker's reservation is released by the sweeper. Rate limits (20 per user per hour, 3 concurrent per tenant) hold | Integration |
| 18 | Demo profile: the default adapter is the fake one, a real call needs the flag, the USD 10 daily cap stops further calls, and an anonymous visitor without the flag never reaches a real call | Integration |
| 19 | Adoption: the created comment stores `source_hint_id` and `ai_assisted`, the text passes the comment sanitiser, and the audit event holds the hint id and category but no hint text | Integration |
| 20 | Guest upload: with no guest-terms clause the project switch cannot be turned on. A guest's document is excluded when the guest uses the exclude control | Integration |

### A1.7 Implementation plan in slices

Phase 10 (AI) in `docs/ROADMAP.md` owns the build. The slices are independent enough to run in parallel after S1.

| Slice | Content | Depends on | Exit |
| --- | --- | --- | --- |
| S0 | Close the UNVERIFIED rows: UAE routes (AWS regional-availability cells, Google's Claude region list, Platform on AWS), PDF limits per platform, converter licences. Record answers in this ADR | none | Every UNVERIFIED row resolved or confirmed as unresolved |
| S1 | `AiReviewPort`, region profile, fake adapter, schema and validator, audit events, budget reservation and cap service, result cache, hint store with read-time policy check, settings and opt-in storage | ADR-0005 tenancy, audit log, the policy service, the tenant data-classification label (GOV-04 follow-up), and the CON scope rules (ADR-0015 to ADR-0018) | The tenant classification label exists and the government-tenant lock can read it. Tests 1, 2, 4, 5, 6, 10, 14 to 20 pass |
| S2 | Claude API adapter (interactive, streaming, refusal fallback, prompt caching, location check), configuration | S1 | Contract suite passes against the adapter with recorded fixtures |
| S3 | Input pipeline: page rasters, text layer, tiling, size limits, S2 price masking, reading from ADR-0007 storage | ADR-0007 pipeline | Tests 3, 12 pass |
| S4 | Evaluation set generator, runner, thresholds, nightly job, cost baseline | S1, S2 | First baseline recorded, thresholds calibrated, tests 7, 8, 9, 13 pass |
| S5 | CAD conversion worker and its licence decision (ADR amendment) | S0, S3 | Converter chosen or CAD declared unsupported |
| S6 | Batch mode with one tenant per batch | S2 | Test 4 passes with batches |
| S7 | UI: opt-in screens, hints panel, adopt and dismiss, "no hints available" states, accessibility and Arabic layout | S1, document control UI | Test 6 end to end |
| S8 | Alerts, dashboards, runbook, pilot with one non-government tenant | S2 to S7 | Pilot sign-off by the leader |

### A1.8 Decisions needing the leader's ruling

Applied after the leader's review of this PR: hint visibility and CON scope (D1), cache scope (D8), the limits of USD 200 per tenant per month, 20 runs per user per hour, 3 concurrent runs per tenant and USD 15 or 150 sheets per document (D8), the atomic budget reservation, the demo profile with the fake default adapter and a USD 10 daily cap, adoption fields, guest uploaders, the S1 dependency, and the retention notes. Still open:

1. **Default region profile for the demo and pilot.** Recommended: `consented_global`, with synthetic data on the demo, and `uae_only` as the default for any production tenant until counsel approves the processing location.
2. **First release PDF only, CAD in slice S5.** Recommended, because reviewers mark up PDFs.
3. **Default `ai.max_class` of S1**, with S2 only on explicit tenant choice and price masking.
4. **Model default.** Fable 5.2 at `effort: high` for the evaluation, with the final choice per document kind set by D9. The leader may prefer a cheaper default for BOQ.
5. **Threshold values in D9** as the starting ratchet.
6. **Whether this amendment replaces the original follow-up** ("verify residency before the AI phase"): recommended, once slice S0 closes.
7. **Threat-model update.** Add the rows from A1.5 to T-33 and ST-23, and set the T-32 AI item to point here.

### A1.9 Open owner questions (business only)

- **k (opt-in wording and who may switch it on).** Is a tenant admin enough to accept "documents are processed outside the UAE for hints", or must the client's legal or IT officer sign? Which tenants (for example private developers) may be offered it without extra paperwork?
- **Who pays for AI use?** Is it included in the plan up to a monthly allowance, or charged per set? This sets the default budget in D8.
- **Which document kinds first?** Drawings only, or BOQs and specifications from the start? The first release can cover all four, but each needs its own evaluation set before it is switched on.

### A1.10 UNVERIFIED facts and deviations

- **UNVERIFIED:** whether any in-UAE inference route exists for any Claude model. Not found on 2026-12-07 for the Claude API, Bedrock (me-central-1 appears as a source region, per-cell support not readable), Google Cloud (regional endpoints serve older models only), Foundry and Claude Platform on AWS. Each needs a direct check of the provider's own page, or a written answer from the provider (slice S0).
- **UNVERIFIED:** CAD converter licences (Open Design Alliance, LibreDWG, `ezdxf`).
- **UNVERIFIED:** PDF and request size limits on Bedrock, Google Cloud and Foundry (only the Claude API figures were read).
- **Retention (verified facts and an UNVERIFIED mitigation).** Fable 5.2 requires 30-day retention and is not available under legacy zero data retention. The same page says Anthropic offers "Enterprise Frontier Safeguards" ZDR (in beta) under which eligible organisations can use these models. Whether the platform operator qualifies, and on what terms, is **UNVERIFIED for this project** and needs a written answer from Anthropic. If it applies, it would shorten the retention on the opt-in screen, but the Batch API is not eligible for zero data retention, so under that arrangement batch is refused. Slice S6 (batch) is then unavailable for such tenants, and they get interactive runs only (at the full interactive price, with no 50 percent batch discount). The Batch API stores request and response data for up to 29 days after the batch is created, is not eligible for zero data retention, and a batch can be deleted after processing with `DELETE /v1/messages/batches/{batch_id}`. The batch adapter therefore deletes each batch once its results are stored (<https://platform.claude.com/docs/en/build-with-claude/batch-processing>, <https://platform.claude.com/docs/en/build-with-claude/zero-data-retention>).
- **UNVERIFIED:** whether PDPL Articles 22 and 23 allow this transfer (GOV-16). Counsel to confirm. The Commercial Terms quote is read from Anthropic's page, but the enforceable terms are those in the signed agreement, which the owner must check.
- **UNVERIFIED:** the assumed token counts (7,300 per sheet, 20,000 output, 6,000 instructions) and the thresholds in D9. Slice S4 replaces them with measurements.
- **Deviation from the brief:** the brief gave a 32 MB request limit. The live pdf-support page says 128 MB on the first-party Claude API. The design does not rely on either figure: it splits documents by page count and cost cap (D4, D8).
- **Sources read on 2026-12-07:** all Anthropic pages are on `platform.claude.com/docs/en/` and are listed in A1.2 and A1.3. The AWS pages are the Bedrock model cards for Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 under `docs.aws.amazon.com/bedrock/latest/userguide/`. A web search summary was used to confirm the in-region status of Fable 5.2 on Bedrock, and that part stays UNVERIFIED at cell level.
