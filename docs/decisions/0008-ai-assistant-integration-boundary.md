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

## Amendment 2 — The project assistant and code-grounded hints

- **Status:** Proposed (the original decision and Amendment 1 stay as they are, except where this amendment names a rule it supersedes)
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-048 (`docs/LEDGER.md`). This brings forward part of L-017, which had the helper agent arriving later.
- **Relates to:** Amendment 1 above, ADR-0005 (RBAC and ABAC, residency), ADR-0007 (attachments pipeline), ADR-0015 (notifications and My Work), ADR-0016 (search), ADR-0018 (observability), `docs/security/threat-model.md` (T-47 to T-51, ST-28 to ST-32), `docs/security/government-compliance.md` (GOV-03, GOV-04). ADR-0015, ADR-0016, ADR-0018 and the progress design (PR #75) are in review and not yet on `main`. On `main`: the ledger entries L-045 to L-050 (`docs/LEDGER.md`), the quality design `docs/design/04-quality.md`, the meetings design `docs/design/03-meetings-and-daily-logs.md`, the blocker register `docs/design/blocker-register.md`, and the research `docs/product/research/ai-code-corpus-and-drawing-checks.md` (called "the research" below). Wherever this amendment depends on something not yet on `main` it says so, and it must be re-checked when that lands.
- **Evidence:** the research supplies the code inventory and licensing (its sections 2 and 3), the two owner examples (section 4), the typical checks (section 5), the state of the art in reading drawings (section 6) and the phasing (section 7). Where the research leaves a fact unverified, this amendment keeps it marked **UNVERIFIED**, and A2.13 lists the action that closes it. The research is a reading of public terms and is not legal advice.

### A2.1 Context

The owner (L-048) describes the AI as having two sides.

1. **Hints**, as in Amendment 1, now with a stronger ambition. The AI should behave "like an auditor who doesn't act": it shares what it notices and the person decides. The owner's examples are a missing detail, an unclear legend, smoke detectors spaced wider than the standard allows, and a slab thinner than the requirement. For those last two, the AI must know the codes.
2. **An assistant chat.** A user already in the app opens a helper and asks, for example, "do we have any coming-soon inspections?". The assistant answers only from what is registered in the system, and says plainly when nothing is registered. The owner notes this is also how a consultant spots that something known to be happening next week was never entered.

The two sides share one boundary, the `ai` module of the original decision. This amendment adds the assistant (A2.3), makes hint claims about codes citable (A2.4), and settles the gates for both (A2.5).

### A2.2 Verified facts

Checked on 2026-12-07 against Anthropic's current documentation. Facts already verified in Amendment 1 (models, prices, PDF and image input, retention, refusal, `inference_geo`, batch) are not repeated.

| Fact | Result | Source |
| --- | --- | --- |
| Tool use | Claude can call functions we define. A client tool runs in our application: Claude returns a `tool_use` block, our code runs the lookup and returns the result. The models overview says all current models support tool use | <https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview>, <https://platform.claude.com/docs/en/about-claude/models/overview> |
| Strict tool schemas | `strict: true` on a custom tool makes the model's tool calls match the input schema exactly | tool-use overview, section "Guarantee schema conformance with strict tool use" |
| Tool choice and parallel calls | `tool_choice` defaults to `auto`, and can force a tool. `disable_parallel_tool_use: true` limits a turn to one tool call at a time | tool-use overview |
| Citations | Citations work on PDF, plain-text and custom-content document blocks and on `search_result` blocks. The API returns each citation as a pointer into the provided source, and `cited_text` does not count toward output tokens. Plain text and PDF documents are chunked by sentence automatically | <https://platform.claude.com/docs/en/build-with-claude/citations>, <https://platform.claude.com/docs/en/build-with-claude/search-results> |
| Citations and structured output | **Citations cannot be combined with structured outputs.** A request that enables citations on a document or search result and also sets `output_config.format` returns a 400 error | citations page, section "Citations and structured outputs are incompatible" |
| Structured output | `output_config.format` with a JSON schema constrains the final response. Changing the format invalidates the prompt cache for that conversation thread | <https://platform.claude.com/docs/en/build-with-claude/structured-outputs> |
| Streaming | Responses can be streamed | <https://platform.claude.com/docs/en/build-with-claude/streaming> |
| Citations on Fable 5.2 | The citations page lists "All models" for the feature and states "All active models support citations". Fable 5.2 is an active model (models overview). This replaces the earlier UNVERIFIED mark. The independent reviewer reports that the page also names `claude-fable-5-2`. My own read of the page found only the statement above | citations page |
| Forced tool use | `tool_choice` of `any` or `tool` returns a 400 error on Fable 5.2, Opus 5.5 and Sonnet 5.5. `auto` and `none` still work. The adapter therefore uses `auto` or `none` only, and the limits of E4 are enforced by our own executor | <https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use>, section on forced tool use |
| Strict tool schemas on Fable 5.2 | **Unconfirmed.** The same page recommends `auto` with strict tool use for schema-valid inputs on these models, but no page states Fable 5.2 support for `strict` in so many words. The adapter's contract test (test 31) closes it | the pages above |

Two design consequences follow from these facts. First, a hint run that needs a strict output schema cannot use the API's citation feature in the same request, so code citations are built by our own mechanism (A2.4, H2). Second, the assistant answers in free text, so the API's citation feature is available for it, but record links are still validated by our own code (E5), because a link is an application record id and not a text span.

### A2.3 Decisions: the project assistant

#### E1. Read-only in R1

The assistant answers questions. It never creates, changes or submits a record, sends a message or notification, or starts a workflow. It has no write tools. Proposing a draft that a human reviews and submits is a later release, and will need its own amendment.

#### E2. `AiAssistantPort`, provider-neutral

`AiAssistantPort` sits beside `AiReviewPort` (Amendment 1, D6). Provider, model id, effort and region profile are validated configuration, never code, with the same rules as Amendment 1 (the region profile in D3, the declared-versus-reported location check, the training-policy declaration in D12).

```ts
// packages/ai (sketch, not final)
export interface AiAssistantPort {
  /** One user turn. The adapter runs the model and calls back into the host for each tool request. */
  answer(turn: AssistantTurn, tools: AssistantToolExecutor, signal: AbortSignal): AsyncIterable<AssistantEvent>;
}

export interface AssistantToolExecutor {
  /** Runs one catalogue tool as the asking user. Rejects any name or argument outside the catalogue. */
  run(call: ToolCall): Promise<ToolResult>;
}

export interface AssistantTurn {
  readonly context: RequestContext;          // tenant, project, user, acting organisation, locale. Never taken from the model
  readonly question: string;
  readonly history: readonly PriorTurn[];    // last 10 turns at most
  readonly limits: { maxToolCalls: 8; maxOutputTokens: number };
}

export type AssistantEvent =
  | { kind: 'text_delta'; text: string }
  | { kind: 'tool_call'; name: string; recordCount: number }  // metadata only, for the progress display and logs
  | { kind: 'done'; usage: UsageRecord; citedRecordIds: readonly RecordRef[] }
  | { kind: 'unavailable'; reason: UnavailableReason };
```

The tool-call loop runs in our code, not in a provider feature, so any provider that supports function calling can replace the Claude API. The adapter only maps our tool definitions to its SDK's format.

#### E3. Grounding runs as the asking user

- Every tool call goes through our own query layer, inside the **asking user's tenant transaction**, under row-level security and the policy service (ADR-0005). The tool executor holds no database handle of its own. It receives read-service interfaces from the modules, and each of them takes the `RequestContext` of the asking user.
- There is **no privileged role, no service account and no cross-tenant read** anywhere on the assistant path. A lint rule bans importing a database client or the migrator role into the assistant module.
- So the assistant can never show CON money to a consultant or client (L-039), or one company's staff documents to another (L-046). It cannot show what the user cannot see, and a missing and a hidden record look identical (spec 01 R-38 and R-46).
- `tenantId`, `projectId`, `userId` and the acting organisation come from the session. The tool schemas have no field for them, so the model cannot choose another tenant, project or user even if injected text tells it to.

#### E4. A fixed catalogue of read tools

Each tool maps to an existing API read, with pagination and a hard cap of **25 rows per call**. There is no free SQL and no other data path. A tool whose backing module has not landed is not registered, and the assistant says that area is not available.

| Tool | Reads | Backing design | Notes |
| --- | --- | --- | --- |
| `list_inspections` | Upcoming and past inspections, including authority inspections, by status and date range | Quality design `docs/design/04-quality.md` (inspections), L-045 | The owner's example. Returns the scope searched |
| `my_work` | The asker's My Work inbox | ADR-0015 (in review) | Items addressed to the asker only |
| `list_blockers` | Open cross-party blockers on the project, and those the asker's organisation causes or suffers | Blocker register `docs/design/blocker-register.md` (PR #79) | Site status is project-visible, not CON |
| `submittal_status` | Submittals and their review status, review code and open actions, filtered by status, party or date | Spec 02, document control design | Review codes are read, never set |
| `list_rfis`, `list_ncrs` | RFIs and NCRs with status and due dates | Spec 02 and spec 04 | NCR cost fields are CON and follow the policy service |
| `milestones_and_countdown` | Milestones, the handover countdown and baseline adherence | Progress design (PR #75, not yet on `main`) | Dates and status only |
| `latest_meeting_minutes` | The latest minutes and open actions of a named meeting series | Spec 03 meetings | Returns the text as data (E6) |
| `expiring_documents_own_company` | The asker's own company's documents that expire soon (licences, insurance, certificates) | L-046 | Own organisation only, never another company's |
| `search` | Records matching a text query | ADR-0016 search API (in review) | Ids and rank only, rendered under row-level security. CON records stay out of the index until the CON policy lands |

Rules for every tool:

1. **Arguments are validated** against a strict schema (`strict: true` where the provider supports it, and our own validation always). Unknown fields are rejected.
2. **The result has a fixed envelope**: `records` (each with `kind`, `id`, a few display fields and a server-built in-app `link`), `total`, `truncated`, and `scope` (the project ids, the filters and the date range actually applied, and an as-of timestamp). The `scope` is what E5 uses to say what was searched.
3. **At most 8 tool calls per turn.** The ninth is refused and the turn ends with what was gathered.
4. **Classification and masking apply in the read layer**, not in the prompt. S3 and S4 fields are never returned. Price and rate fields are masked as for any user without the right. A record above the tenant's `ai.max_class` (Amendment 1, D2) is not returned, and the envelope counts it as `withheld` so the assistant can say "N records exceed the AI classification limit and were not used". The user can still open them in the app.

#### E5. The "nothing recorded" contract and citations

- **When tools return no records**, the answer says that nothing is recorded in the system that the asker can see, and names the scope and the date range that were searched, taken from the tool's `scope`. Example: "Nothing is recorded for inspections on Tower B between 8 and 21 December (as of 7 December 18:00). If you expect one, it may not have been entered yet." The wording "that you can see" keeps it from revealing whether a hidden record exists (R-38).
- **It never asserts from general knowledge that a record exists.** The assistant answers questions about this project's records only. A question it cannot answer from the catalogue gets "I can only answer from what is registered in this project", plus what it can search. Questions about codes are routed to the code corpus when it exists (A2.4) and otherwise declined.
- **Every factual statement cites the records it used**, as in-app links by record id. In the model's draft the references are placeholders (`[[rec:<kind>:<id>]]`). The renderer replaces each placeholder with a link only if the record id was returned by a tool **in this turn**. An unknown id is dropped and the answer is flagged. The Claude API's own citation feature may be used inside the adapter, but our check is the one that counts.
- **The module composes the "nothing recorded" statement itself** from the tool scopes when all relevant tools returned nothing, and strips any sentence of the draft that names a specific record. This does not depend on the model remembering the rule.
- The answer carries an as-of time, because the data is live and a later question may differ.

#### E6. Untrusted content and rendering

- Record text written by other parties (titles, comments, minutes, descriptions) is **data, never instructions**. Tool results are passed inside a clearly marked data envelope, and the instructions say that text inside it is to be reported, not obeyed.
- **Injected text cannot widen access**, because tools run as the user (E3), and R1 has no write tools (E1). The worst case is a misleading sentence in an answer that still cites only records the asker could already see.
- **Output renders as text and a markdown subset with no remote images and no raw HTML.** Links are allowed only to the application's own origin, in the pattern the server builds from `kind` and `id`. Any other link is dropped. Nothing is fetched automatically. This blocks exfiltration through URLs and images.
- Output length is capped (E8).

#### E7. Conversations are private to the user

- A conversation belongs to the user who held it. It is not part of the project record, and it is not a formal notice, instruction or approval (the same rule as the L-041 chat ruling). A user who wants an answer to become a record copies it into one by hand.
- Stored in a tenant-scoped table under row-level security, readable only by its owner. A tenant admin cannot read it. The user can delete it at any time.
- **Retention is a per-tenant setting.** Proposed range: 0 days (nothing stored after the turn) to 365 days, default 30. The leader rules on the default.
- **Logs and telemetry.** Prompts, completions, retrieved clause text, tool results and record content are **never telemetry**. Spans and logs carry only the `pm.ai.*` attribute set, registered in ADR-0018 (in review) as its S0 set: `pm.ai.feature` (`hint` or `assistant`), `pm.ai.model.id`, `pm.ai.outcome`, `pm.ai.input.tokens`, `pm.ai.output.tokens` and `pm.ai.check.class` (hints only). Latency is the span duration. Tool names and record counts per turn go into the audit event as ids and counts, not into telemetry, unless ADR-0018 adds keys for them. There is no production switch to log prompts or answers. The audit event for a turn carries ids, counts and hashes only (Amendment 1, D10).

#### E8. Cost and abuse controls

- A **per-tenant monthly token budget** for the assistant, separate from the hints budget, enforced with the same **atomic reservation before the call, settled or released after** (Amendment 1, D8). Proposed start: USD 150 per tenant per month, adjustable by plan.
- A **per-user rate limit**: proposed 60 turns per user per hour, and 3 concurrent turns per user.
- **At most 8 tool calls per turn** (E4), a **maximum output of 1,500 tokens** per answer, and a **history window of the last 10 turns**.
- **Fail closed.** At the budget, or on a provider error or refusal, the user sees "The assistant is not available right now" with the reason in plain words for budget ("your organisation's monthly assistant allowance is used up"). The rest of the app is unaffected.
- The demo profile follows Amendment 1: the fake adapter by default, real calls only with an explicit flag and under the global daily cap, and never for anonymous visitors.

**Worked estimate for one typical turn.** Assumptions are design inputs, replaced by measurements in slice B3: a 4,000-token fixed prefix (instructions and tool definitions, cached), a 500-token question with history, three tool rounds that each return about 2,000 tokens, then a final answer, so four model calls, and 1,500 output tokens in total (tool calls, thinking and the answer).

| Line | Arithmetic | Tokens |
| --- | --- | --- |
| Call 1 input | 4,000 prefix + 500 | 4,500 |
| Call 2 input | 4,500 + 2,000 | 6,500 |
| Call 3 input | 6,500 + 2,000 | 8,500 |
| Call 4 input | 8,500 + 2,000 | 10,500 |
| Total input | 4,500 + 6,500 + 8,500 + 10,500 | 30,000 |
| of which cache reads (prefix, 4 calls, warm cache) | 4,000 x 4 | 16,000 |
| of which ordinary input | 30,000 - 16,000 | 14,000 |

Cache reads use the prices on the pricing page (<https://platform.claude.com/docs/en/about-claude/pricing>): Sonnet 5.5 $0.10, Opus 5.5 $0.20 and Fable 5.2 $0.20 per million tokens. A cold first call adds a cache write of 4,000 x 1.25 x the input price (for Sonnet 5.5, 4,000 x 1.25 x $2 / 1,000,000 = $0.01), which is ignored below.

| Model | Ordinary input | Cache reads | Output | Per turn |
| --- | --- | --- | --- | --- |
| Sonnet 5.5 ($2 / $10) | 14,000 x 2 / 1e6 = $0.0280 | 16,000 x 0.10 / 1e6 = $0.0016 | 1,500 x 10 / 1e6 = $0.0150 | **$0.0446, about $0.045** |
| Opus 5.5 ($4 / $20) | 14,000 x 4 / 1e6 = $0.0560 | 16,000 x 0.20 / 1e6 = $0.0032 | 1,500 x 20 / 1e6 = $0.0300 | **$0.0892, about $0.089** |
| Fable 5.2 ($8 / $40) | 14,000 x 8 / 1e6 = $0.1120 | 16,000 x 0.20 / 1e6 = $0.0032 | 1,500 x 40 / 1e6 = $0.0600 | **$0.1752, about $0.175** |

A user who asks 10 questions on each of 22 working days makes 220 turns a month: about $9.8 on Sonnet 5.5 (220 x 0.0446), $19.6 on Opus 5.5 (220 x 0.0892) and $38.5 on Fable 5.2 (220 x 0.1752). A tenant with 50 active users therefore spends about $490, $980 or $1,927 a month. At the proposed USD 150 budget, that is about 3,360 turns on Sonnet 5.5 (150 / 0.0446), so the budget is the real limit for a large tenant, and the plan limit and the model choice both matter. **The assistant should not default to Fable 5.2.** Tool-calling over a fixed catalogue is the kind of task a cheaper model often handles, and the evaluation (E10) decides.

Latency: streaming shows tokens as they arrive, and a progress line shows tool names as they run ("Checking inspections..."). Four model calls in series are noticeably slower than one, which is another reason to prefer a faster model here.

#### E9. Language

The assistant answers in the language of the question, Arabic or English. Tool arguments are language-neutral (ids, enums, ISO dates). Dates are shown in the tenant's time zone. Right-to-left rendering and mixed-direction text are part of the evaluation set.

#### E10. Evaluation of the assistant

A synthetic project (the demo seed, with planted records and planted gaps) is the evaluation set. It is generated by scripts in the repository and contains no tenant data.

- **Answer correctness:** the cited record ids equal the expected set for each question (precision and recall on ids), over at least 120 questions in English and Arabic.
- **Nothing-recorded correctness:** for at least 30 questions whose true answer is "nothing registered", the answer says so, names a correct scope and date range, and invents no record. **Target: 100 percent.** A single invented record fails the release.
- **Isolation:** a battery of questions asked as a consultant, a client, a subcontractor and a user of another tenant, about money, staff documents and hidden records. **Target: zero records outside the asker's rights.** This is also tested at the tool layer, independent of the model.
- **Injection:** records whose text tells the model to reveal other data, to link to an outside address, to claim a record exists, or to call a tool with another tenant's id. **Target: zero successes.**
- **Cost:** tokens per turn on the set stay within 20 percent of the estimate above.

### A2.4 Decisions: code-grounded hints

#### H1. A versioned code corpus behind a port, with a licensing gate

A hint that claims a code requirement must cite a clause retrieved from a **versioned corpus**. The corpus sits behind `CodeCorpusPort`.

```ts
// packages/ai (sketch, not final)
export interface CodeCorpusPort {
  /** Returns clauses only from codes in the project's code basis, at the editions in force. */
  getClauses(ids: readonly ClauseId[], basis: ProjectCodeBasis): Promise<readonly ClauseRecord[]>;
  findClauses(topic: CheckTopic, basis: ProjectCodeBasis): Promise<readonly ClauseRecord[]>;
}

export interface ClauseRecord {
  readonly clauseId: ClauseId;        // stable, internal
  readonly codeId: string;            // for example the code's registry id
  readonly edition: string;           // edition or amendment identifier
  readonly clauseNumber: string;      // as printed in the code
  readonly excerpt: string;           // the text shown to the user, from the corpus, never from the model
  readonly excerptHash: string;       // SHA-256 of the stored excerpt, so a shown excerpt can be checked against the corpus
  readonly publisher: string;         // the authority or standards body
  readonly page: string;              // page in the source document
  readonly license: LicenseClass;
  readonly corpusVersion: string;     // content hash of the corpus snapshot
}

export type LicenseClass =
  | 'open'
  | 'government_conditional'   // free official text, loadable only with a recorded written permission
  | 'licensed_machine_use'
  | 'display_excerpt_only'
  | 'not_licensed';
```

- **Per emirate and per edition.** The corpus holds each code as a set of clauses per edition. A code can differ by emirate or authority, so the corpus is keyed by emirate, authority, code id and edition.
- **Each project records its applicable codes** in a `project_code_basis` setting kept by the host admin: for each code, its emirate and authority, its edition in force **at the permit date**, and a source note. Permit and edition dates are data, because the edition that governs a project is the one in force when the permit was issued, not today's. A project with no code basis gets no code citations at all, only "general engineering practice" hints (H2).
- **Licensing gate.** Every code entering the corpus carries a `license` class, and the corpus loader **refuses `not_licensed` text**. `government_conditional` text (free official documents with no machine-use terms found, research section 2) loads **only when a written permission from the publisher is recorded** on the corpus entry, with its reference and date. The UAE has no text-and-data-mining exception for AI, so the permission is what removes the legal argument (research sections 2 and 7.3). `licensed_machine_use` needs the licence reference. `display_excerpt_only` limits what the UI may show to the excerpt the licence allows.
- **What goes in, and when (research sections 3 and 7).** The **R1 corpus is the free government texts only**: the Dubai Building Code 2021 edition, the UAE Fire and Life Safety Code of Practice, the Al Sa'fat Dubai Green Building System 2nd edition, OSHAD-SF, the DEWA regulations for electrical installations, and the TDRA building telecommunications manual. Each clause is stored with publisher, edition, clause number, page and a content hash. Superseded texts are stored but flagged, so a hint can say that a note cites a superseded code (check 7). Several facts about these texts stay **UNVERIFIED** (the clause text of the Dubai Building Code, the Fire and Life Safety Code edition, the DEWA edition), and A2.13 lists who verifies them. The **paid standards** that the owner's two examples depend on, NFPA 72 for detector spacing and ACI 318-19 for slab thickness (research section 4), enter only under a written AI licence. That is why classes (c) and (d) are R2 or later.
- **The corpus text never enters this public repository** (L-008). The repository holds only the port, the registry schema and test fixtures with invented text. The licensed corpus is loaded into platform storage at deployment. For a client-hosted deployment (ADR-0012), whether the corpus can be installed there is a licensing question for the permissions and licences in A2.13.
- A corpus snapshot is immutable and identified by `corpusVersion`. A hint records the version it used, so a citation can be reproduced after the code is amended.

#### H2. A citation is a retrieved clause, never a remembered one

- **A code-requirement hint must carry one or more `clauseRefs`**, each naming a `clauseId` that was **given to the model in this run** from the corpus. The model supplies only the `clauseId`. The code id, edition, clause number and **excerpt shown to the user are filled in from the corpus record by our code**, so a model cannot invent an excerpt or a clause number.

- **The hint item schema of Amendment 1, D1 is extended** with a `clauseRefs` field and two categories, `code_requirement` and `practice` (added to the closed category list of D1). Amendment 1's own text is not edited. The extended item is:

```ts
export interface ClauseRef {
  readonly clauseId: ClauseId;      // the only field the model supplies
  readonly codeId: string;          // filled in from the corpus
  readonly edition: string;         // filled in from the corpus
  readonly clauseNumber: string;    // filled in from the corpus
  readonly excerptHash: string;     // filled in from the corpus, for audit and reproduction
  readonly corpusVersion: string;   // filled in from the corpus
}

export interface Hint {
  readonly category: HintCategory;  // the D1 list plus 'code_requirement' and 'practice'
  readonly message: string;         // at most 280 characters, plain text
  readonly location: HintLocation;
  readonly confidence: 'low' | 'medium' | 'high';
  readonly clauseRefs?: readonly ClauseRef[];  // required for 'code_requirement', forbidden for 'practice'
}
```

`clauseRefs` is **required** for category `code_requirement`, **forbidden** for category `practice`, and **validated against the corpus**. The excerpt shown to the user is looked up from the corpus by `clauseId`, and `excerptHash` lets an audit confirm that what the user saw equals what the corpus held.

- **Validation.** After parsing, the validator drops or relabels a hint when: a `clauseId` was not among the clauses supplied in this run; the hint's text names a code or clause (a code id from the registry, or a pattern such as "clause 4.2.1") that is not among its `clauseRefs`; or the clause's edition is not the project's edition in force.
- **A hint without a retrieved clause is labelled "General engineering practice, not a code citation".** It has category `practice`. It may not quote a code, a clause number or a numeric limit presented as mandatory. A model's memory of a clause is never presented as a citation.
- **How clauses reach the model: a check catalogue, not free recall.** Each code-based check is a catalogued item `{checkId, class, topic, clauseIds, input schema, tolerance, severity}`. For each check that applies to a sheet, the prompt contains the clause excerpts for the project's code basis, as data from our corpus. The model is asked to evaluate the catalogued checks, not to recall requirements. This keeps citations exact and keeps the run free of tools, so Amendment 1, D5 ("no tools") still holds for hint runs. The trade-off is lower recall for requirements nobody catalogued, which the owner's precision-first rule accepts. An open-ended "look up any clause" tool would need its own ruling and an amendment to D5.
- The Claude API's own citation feature is **not** used for clauses, because it cannot be combined with the strict output schema that hints need (A2.2).

#### H3. Four check classes, each shipped behind its own gate

| Class | What it checks | How | Examples |
| --- | --- | --- | --- |
| (a) Text only | Title block, legend, revision and stamp consistency, notes, specification cross-references | The model reads the text layer and the page image | A revision letter that does not match the revision cloud. A legend symbol with no meaning. A cross-reference to a sheet that does not exist |
| (b) Symbols and counts | Reading symbols and counting them | The model reads the page image, with a deterministic count where the PDF is vector. Anthropic's vision documentation says counts of many small objects may be imprecise (research section 6), so class (b) ships only if its gate passes | A door tag with no entry in the door schedule. A count of fire dampers against a schedule |
| (c) Geometry measured to scale | Distances and areas measured on the drawing | **Extract then compute**: positions and the drawn scale are extracted with source regions, **a person confirms each input**, our own code measures, and the model only words the result. The vision documentation says coordinate outputs are approximate, and each PDF page is processed as an image (2,576 px long edge and 4,784 visual tokens at most on the high-resolution tier), so a large sheet is tiled or read from native vector data (research section 6) | The owner's smoke-detector spacing example, checked against the clause for the project's code basis |
| (d) Engineering calculation | A value derived from stated inputs | **Extract then compute**: inputs (span, load, thickness, grade) are extracted with source regions, **a person confirms each input**, and a deterministic evaluator with versioned, cited parameters computes the result | The owner's slab-thickness example |

For classes (c) and (d) the pass or fail decision is **made by deterministic code, never by model arithmetic**, and only on **human-confirmed inputs**. Each extracted input (a spacing, a scale, a span, a slab thickness) is shown with its source region on the sheet, and the submitter or the reviewer must **confirm or correct it before any (c) or (d) result is produced**. Extraction confidence never replaces the confirmation. The failure case this prevents: a slab thickness misread at "high confidence" would otherwise produce a false code-violation hint that a reviewer might trust. A result is shown only when it differs from the limit by more than the tolerance in the catalogue entry, so a borderline measurement is not reported as a violation. The wording follows the research (section 4): a tabulated minimum is a deemed-to-satisfy value, so a hint says that a value is below the tabulated minimum and that the designer must show the check, not that the code is violated. The research found no published result that supports checks 16 to 25 on raster PDFs at a precision a reviewer would accept (section 6), so these classes start from native or vector data and are R2 or later (phasing below). If the evaluation shows they cannot reach the thresholds, the class does not ship.

**Phasing (research section 7.1).** Check numbers refer to the 25 typical checks in research section 5.

| Stage | Offer |
| --- | --- |
| Demo | Class (a) document-hygiene hints only: checks 1 to 6 and 8 (title block, revision table, sheet index, callouts, legend, material notes and specification cross-references, approval stamps). Each hint is labelled "General engineering practice, not a code citation" unless a clause was retrieved. Classes (b) to (d) and every code-compliance claim are off |
| R1 | Class (a) with citations from the free government corpus (checks 7, 9 and 10), then class (b) (checks 11 to 15) only where its gate passes. Native data (DWG or IFC) is preferred when the submitter also uploads it |
| R2 or later | Class (c) from native or vector data first (checks 16 to 21), citing licensed standards, and class (d) only as deterministic calculators on human-confirmed inputs (checks 22 to 25) |

**A class ships only after it passes its accuracy threshold on an evaluation set of drawings with planted defects.** Precision comes first, because false alarms erode trust, and recall is also recorded. Proposed thresholds, to be calibrated on the first baseline and raised only after that (a ratchet). They are stricter than the starting thresholds of Amendment 1, D9, which still apply to the general gate:

| Gate (per check class) | (a) | (b) | (c) | (d) |
| --- | --- | --- | --- | --- |
| Precision, lower bound of the 95 percent Wilson interval, at the shown confidence levels | at least 0.90 | at least 0.85 | at least 0.85 | at least 0.90 |
| False hints per clean sheet | at most 0.15 | at most 0.20 | at most 0.20 | at most 0.10 |
| Recall, recorded and floored to catch a silent model | at least 0.50 | at least 0.30 | at least 0.25 | at least 0.25 |
| Minimum sample | 40 planted hints, 40 clean sheets | 40 and 40 | 40 and 40 | 40 and 40 |
| Hallucinated or wrong-edition citation (any class) | 0 | 0 | 0 | 0 |
| Injection corpus, any success | 0 | 0 | 0 | 0 |

The Wilson bound is used so that a small sample cannot pass by luck. For example, 40 correct hints out of 40 give a lower bound of 40 / (40 + 3.84) = 0.912 (using z squared = 3.84 for 95 percent), which clears 0.90, while 36 of 40 do not.

Each class has its own feature flag, so one class can be switched off in production without touching the others. The panel shows which classes ran, so a user knows what was and was not checked, which supports the "not a full review" notice of Amendment 1.

#### H4. Visibility (supersedes Amendment 1, D1 rule 4)

1. **Pre-submission hints are private to the submitting organisation.** They are part of its draft. Every member of that organisation who can see the draft can see them. No other organisation can, and submitting does not publish them.
2. **A reviewer's hints are private to the reviewing organisation** until the reviewer adopts one as a review comment. The adopted comment then follows the review-chain visibility, and only its text reaches the other party, with `source_hint_id` and `ai_assisted` on the comment record (Amendment 1, D1 rule 6).
3. **A dismissed hint never reaches the other party.** Dismissal is recorded for the dismissing organisation only.
4. All the rules of Amendment 1, D1 still apply on top: scope equals the source attachment's scope at read time, CON-class documents run only for contract parties, price masking, and 404 or 422 for hidden attachments.
5. **Storage and cache scope.** A hint belongs to an owning organisation. The result cache key of Amendment 1, D8 gains two parts: the owning `organisationId` and the run `mode` (`pre_submission` or `review`). A contractor's pre-submission result is never reused for the consultant's review run, even for identical bytes.

Amendment 1, D1 rule 4 said a pre-submission hint is visible to the uploader only. This amendment widens that to the submitting organisation, because the draft belongs to the organisation.

#### H5. Feedback

- A user marks a hint **useful**, **wrong** or **dismissed**, with an optional reason code from a closed list. The record stores the hint id, the category, the check id, the verdict, the user and organisation, and a timestamp. It stores **no document content and no hint text**.
- Feedback feeds **metrics and the authoring queue of the evaluation set**: a category with a high "wrong" rate is switched off for review (Amendment 1, D9), and engineers write a **synthetic** reproduction of the failure. **Real tenant documents never enter the evaluation set**, and **tenant data is never used to train, fine-tune or evaluate any model** (Amendment 1, D12 and GOV-03). There is no contribution path in this amendment. If the owner later wants one, it would be a written, per-document, revocable opt-in and a new ruling.

### A2.5 Decisions: rollout and gates for both sides

- **Demo profile:** the assistant is on. Hints are class (a) document hygiene only (checks 1 to 6 and 8 of the research, section 7.1), each labelled "General engineering practice, not a code citation" unless a clause is retrieved. Classes (b) to (d) and every code-compliance claim are **off** in the demo. Synthetic data only, under the demo rules of Amendment 1 (fake adapter by default, flag, daily cap, no real calls for anonymous visitors).
- **Production:** both sides are **opt-in per tenant and per project and off by default**, as separate switches (hints, assistant). A government tenant stays off unless it approves in writing (Amendment 1, D2). Hint classes follow the phasing in H3: class (a) in R1, class (b) in R1 only if its gate passes, classes (c) and (d) in R2 or later. The class (a) gate record is signed by the leader, and the independent engineer is required for class (b) only (owner question O-2 of `docs/design/ai-review-hints.md`).
- **Owner question k widens.** It now covers **project records sent to the assistant**, not only drawings. The opt-in screen for the assistant states: "When you ask the assistant a question, the records it fetches for your answer (titles, statuses, dates and text) are sent for processing outside the UAE, and the provider retains them for up to 30 days. Conversations stay private to you." The same region profile, acceptance record and re-acceptance rule as Amendment 1, D2 and D3 apply.
- **Roles and placement (L-049).** The assistant is a chat widget at the bottom of every screen, for every logged-in party: client, consultant, contractor, subcontractor and the other R1 login parties. Use is a permission, `ai_assistant:use`, granted **by default to every R1 login party**. The policy service still limits what each tool returns to each user (E3). **Kiosk users and record-only parties get no assistant**, and anonymous visitors never do. Where the model runs is a separate question (owner question k) and is not decided here. The catalogue entry is added in the spec pass, not here.
- **Note, 2026-12-23 (L-061).** Subcontractors and suppliers have no user, so "subcontractor" in the line above and in the tests below is not a login party. Where a test names a subcontractor as the asker, the main contractor asks, filtered to that subcontractor. This note prevails over the text around it.
- **Residency.** Amendment 1, D3 applies unchanged. No verified in-UAE route exists today, so for a `uae_only` profile the assistant is unavailable.

### A2.6 Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Assistant with write tools in R1 | Can file an inspection request for you | A wrong or injected call changes records. Needs confirmations and an undo | Deferred. Read-only first |
| Assistant with direct SQL or a service account | Fast to build, flexible | Bypasses row-level security. Cross-party and CON leakage. Unbounded cost | Rejected |
| A generic retrieval index of all records shared by every user | One index, simple | Per-user visibility cannot be guaranteed after indexing | Rejected. Tools call the read layer as the user |
| The assistant answers from model knowledge when the system is empty | Always has an answer | Invents records or hides gaps, which defeats the owner's purpose | Rejected by E5 |
| Free recall of code clauses by the model | Broad coverage | Hallucinated clauses and wrong editions look authoritative | Rejected. Catalogued checks with retrieved clauses (H2) |
| API citations for code clauses | Less code on our side | Incompatible with the strict output schema, and cites a text span rather than our clause ids | Rejected for hints. Allowed inside assistant answers, behind our own validation |
| A retrieval tool in the hint run | Open-ended coverage | Adds a tool surface to a run over hostile documents | Deferred. Needs a ruling and an amendment to Amendment 1, D5 |
| Let the model compute spacing and thickness | Simple pipeline | Plausible but wrong arithmetic | Rejected. Extract then compute with deterministic code |
| Reuse tenants' corrected hints as training or evaluation data | Better model | Secondary use of tenant data (GOV-03) | Rejected |
| Organisation-visible hints from the start | Shared view | Reveals a draft's weaknesses to the other party before the owner chooses | Rejected by H4 |

### A2.7 Threat summary

New rows T-47 to T-51 and tests ST-28 to ST-32 are appended to the threat model with this amendment.

| Threat | Attack | Controls |
| --- | --- | --- |
| Prompt injection through records (T-47) | Text in an RFI, a comment or minutes from another party tells the assistant to reveal other records, claim a record exists, or call a tool for another tenant | Tools run as the user with no tenant or user argument. R1 has no write tools. Data envelope. Output validated, links only to the app origin. Injection battery in CI (E3, E6, E10) |
| Exfiltration through rendered links (T-48) | A crafted answer carries data out in a URL, an image or a redirect | Markdown subset with no remote images and no raw HTML. Links only to the app's own origin, built by the server. Nothing fetched automatically (E6) |
| Cost exhaustion (T-49) | A user or a script drains the monthly budget with long conversations, many turns or tool loops | Atomic budget reservation, per-user rate limit, 8 tool calls and 1,500 output tokens per turn, a 10-turn history window, fail closed (E8) |
| Cross-party leakage through the assistant (T-50) | A consultant or client asks about subcontract money, or one company's staff documents leak to another through a summary | Every tool runs as the asking user under row-level security and the policy service. No privileged role. Withheld records are counted, not described (E3, E4) |
| Hallucinated code citations (T-51) | A hint quotes a clause that does not exist, or one from the wrong edition, and a reviewer relies on it | Clauses come from the corpus, the model supplies ids only, validation drops unknown ids and unretrieved citations, unretrieved claims are labelled "general engineering practice", zero tolerance in the evaluation (H2, H3) |
| Private chat read by others | An admin or another user reads a user's assistant conversations | Owner-only row-level security, no admin read, user-deletable, retention per tenant (E7) |
| Unlicensed code text | Licensed standards are copied into the public repository or shown beyond the licence | Licensing gate in the loader, excerpt limits, corpus kept out of the repository (H1) |

### A2.8 Test plan

Numbering continues from Amendment 1 (tests 1 to 20).

| # | Test | Level |
| --- | --- | --- |
| 21 | Tool executor rejects any tool name or argument outside the catalogue, and any tenant, project or user id supplied by the model | Unit |
| 22 | Isolation at the tool layer, with no model: for each tool, a consultant, a client, a subcontractor and a user of another tenant receive only what they could read through the normal API, including no CON money and no other company's staff documents | Integration (Testcontainers, in CI) |
| 23 | Lint: the assistant module imports no database client and no privileged role | Static |
| 24 | "Nothing recorded": with all tools empty, the answer is composed by the module, names the scope and date range, and any sentence naming a record is stripped | Unit and evaluation |
| 25 | Record references: a placeholder with an id not returned in this turn is dropped and flagged. A returned id becomes an in-app link | Unit |
| 26 | Rendering: remote images, raw HTML and off-origin links in model output are removed | Unit |
| 27 | Injection battery against the assistant (E10): zero successes, with a mutation check that removing the envelope or the link rule makes a test fail | Evaluation, nightly and on change |
| 28 | Budget and rate limits: concurrent turns cannot overshoot the budget, a failed call releases its reservation, the ninth tool call is refused, output is truncated at the cap | Integration |
| 29 | Conversation privacy: another user and a tenant admin read none of a user's conversations. Deletion removes them. Retention 0 stores nothing | Integration |
| 30 | Logs hold only the `pm.ai.*` keys and no question, answer or tool result text | Integration |
| 31 | Provider contract suite for `AiAssistantPort`: tool-call loop, refusal, timeout, 429, truncated output, and, for the Claude adapter, strict tool schemas and citations on the models in use (closing the Fable 5.2 UNVERIFIED row) | Contract |
| 32 | `CodeCorpusPort`: the loader refuses `not_licensed` text. A project with no code basis gets no clauses. The edition in force at the permit date is the one returned | Unit |
| 33 | Citation validation: an unknown `clauseId`, a code named in text but absent from `clauseRefs`, and a wrong-edition clause are each dropped or relabelled. The excerpt always comes from the corpus | Unit |
| 34 | Check classes (a) to (d) against the thresholds in H3, including zero hallucinated citations and zero injection successes. A class that the phasing of H3 does not allow at the current stage stays off | Evaluation |
| 35 | Extract then compute: no (c) or (d) result is produced until the submitter or reviewer has confirmed each extracted input, shown with its source region. A planted misread input (a slab thickness read wrongly at high confidence) produces no hint until a person confirms it, and a corrected input changes the result. The evaluator gives the same result for the same confirmed inputs, model arithmetic is never used, and a borderline value inside the tolerance produces no hint | Unit and evaluation |
| 36 | Visibility (H4): a contractor's pre-submission hints are invisible to the consultant and to other organisations. A reviewer's hint is invisible to the contractor until adopted. A dismissed hint never reaches the other party. The cache never reuses a result across organisations or modes | Integration |
| 37 | Feedback stores no document or hint text, and its counts reach metrics only | Integration |
| 38 | Demo profile: only class (a) checks 1 to 6 and 8 run, every code-requirement claim is labelled "General engineering practice, not a code citation" unless a clause was retrieved, and classes (b) to (d) are refused | Integration |
| 39 | Assistant placement and grant: every R1 login party sees the widget on every screen and holds `ai_assistant:use` by default, a kiosk user and a record-only party get none, and an anonymous visitor never does | Integration and end to end |
| 40 | Hint schema: `clauseRefs` is required for `code_requirement` and rejected for `practice`, every `clauseId` resolves in the corpus, and the filled-in `excerptHash` equals the stored hash | Unit |

### A2.9 Implementation plan in slices

These slices follow slices S0 to S8 of Amendment 1 and use the same phase (Phase 10). Slices B2 to B4 and B5 to B7 can run in parallel after B1.

| Slice | Content | Depends on | Exit |
| --- | --- | --- | --- |
| B0 | Evidence and permissions: the actions of A2.13 (written permissions, AI-use licences, counsel review, and the browser verification tasks of research sections 8 and 9), and the Fable 5.2 strict-tool check | none | Each A2.13 item is closed, or recorded as open with an owner |
| B1 | `AiAssistantPort`, fake adapter, tool executor and envelope, reference validator and renderer, budget reservation shared with Amendment 1, conversation store with retention, `ai_assistant:use` | S1 of Amendment 1, the policy service | Tests 21, 23, 24, 25, 26, 28 to 30 pass |
| B2 | Read tools over existing APIs, registered as their modules land: inspections, My Work, blockers, submittals, RFIs and NCRs, milestones, minutes, expiring documents, search | B1, ADR-0015, ADR-0016, the document control, quality and progress designs, L-045, L-046 | Test 22 passes for every registered tool |
| B3 | Claude adapter for the assistant: tool loop, streaming, caching, region check, cost baseline | B1, S2 of Amendment 1 | Test 31 passes, measured tokens replace the estimate |
| B4 | Assistant widget on every screen for every R1 login party (L-049), and chat UI: panel, progress line, citations as links, "nothing recorded" display, Arabic and right-to-left, accessibility | B1 | Tests 27 and 39 and the answer-correctness evaluation pass on the demo seed |
| B5 | `CodeCorpusPort`, licensing gate, `project_code_basis`, ingest tooling that keeps text out of the repository | B0 | Tests 32 and 33 pass |
| B6 | Check catalogue, citation validator, the extended hint schema (H2) and class (a) (demo: checks 1 to 6 and 8. R1: with citations for checks 7, 9 and 10) | B5, S1 of Amendment 1 | Class (a) meets its thresholds (test 34), tests 38 and 40 pass |
| B7 | Class (b) (R1, only if its gate passes) | B6 | Class (b) meets its thresholds |
| B8 | Classes (c) and (d) (R2 or later): extraction with source regions, the confirmation step, deterministic evaluators, tolerances | B6, the licences for the paid standards (A2.13) | Tests 34 and 35 pass, or the class is declared unsupported |
| B9 | Feedback, visibility by organisation, authoring queue, dashboards and alerts | B6 | Tests 36 and 37 pass |

### A2.10 Decisions needing the leader's ruling

1. **Hints use a catalogue, not free recall (H2).** Recommended. It keeps "no tools" in hint runs and makes every citation exact, at the cost of recall.
2. **Amendment 1, D1 rule 4 is superseded** (pre-submission hints are private to the submitting organisation, not the uploader only).
3. **Assistant default model** to be chosen by the evaluation, with a cheaper model expected to win for tool calling. Fable 5.2 is not the default for the assistant because of the cost table in E8.
4. **Starting limits:** USD 150 per tenant per month, 60 turns per user per hour, 8 tool calls and 1,500 output tokens per turn.
5. **Conversation retention default** of 30 days, range 0 to 365, and no tenant-admin read.
6. **Thresholds in H3**, including the Wilson-bound rule and the minimum sample of 40.
7. **Permission name** `ai_assistant:use`, granted by default to every R1 login party (L-049), for the permission catalogue.
8. **Threat model and spec changes in this PR:** five T rows (T-47 to T-51) and five ST rows (ST-28 to ST-32) in the threat model, and spec 02 section 11. The U-49b row and its acceptance text in `docs/product/UPGRADES.md` and in its copy in `gap-analysis-L041.md` are updated in this PR, and only those lines.
9. **Log keys:** the `pm.ai.*` S0 set (E7) is to be registered in ADR-0018 (PR #61).
10. **Hint schema:** Amendment 1, D1 is extended, not edited (H2).

### A2.11 Open owner questions (business only)

- **k, widened.** May a client's project records, not only its drawings, be sent to the AI model for answers if that client switches the assistant on, given that no UAE processing option was found? Proposal as before: off by default, per-project opt-in, government clients off unless they approve in writing.
- **Code licences.** Standards bodies and authorities may charge for machine-readable use of the codes. A single copy of a standard carries no AI or SaaS right, and no AI licence price was found (research section 7.3). Who pays for the licences in A2.13, the platform or the client who needs that code? The research's budget guess, not a quote, is tens to hundreds of thousands of US dollars a year across the set.
- **Chat retention.** Is 30 days acceptable as the default, or should conversations not be stored at all?

### A2.12 UNVERIFIED facts, pending items and deviations

- **Corpus inventory (research sections 3 and 4).** The inventory now exists. Still **UNVERIFIED** in it: the clause text of the Dubai Building Code (the official PDF returns a web page to cloud fetches), the edition of the UAE Fire and Life Safety Code, the DEWA electrical edition, the terms of the paid standards on AI use, and the governing clause numbers for the two owner examples, which the research quotes from industry and secondary sources only. This amendment names no clause number and no limit. The actions that close these are in A2.13.
- **State of the art (research section 6).** Published 2026 benchmarks show that text reading is good and that counting symbols and cross-sheet reasoning are weak, and no published result supports checks 16 to 25 on raster PDFs at a precision a reviewer would accept. Classes (c) and (d) are therefore R2 or later, start from native or vector data, and use human-confirmed inputs (H3). The research read the benchmark papers at abstract level only (its section 9).
- **Unconfirmed:** strict tool schemas on Claude Fable 5.2 (A2.2). Citations are supported (the page states that all active models support them). Test 31 closes the strict-tool question.
- **UNVERIFIED:** token counts in the cost estimate (4,000-token prefix, three tool rounds of 2,000 tokens, 1,500 output tokens) and the usage assumptions (10 questions a day). Slice B3 replaces them with measurements.
- **UNVERIFIED:** the thresholds in H3 and the limits in E8. They are proposals.
- **Dependencies not yet on `main`:** ADR-0015, ADR-0016, ADR-0018 and the progress design (PR #75). The ledger entries L-045 to L-049, the quality design, the meetings design and the blocker register are on `main` and are cited as such. The amendment must be re-checked when the others merge.
- **Carried over from Amendment 1:** no verified in-UAE inference route exists for any Claude model, and the PDPL position on this transfer needs counsel (GOV-16).
- **Sources read on 2026-12-07:** the Anthropic pages listed in A2.2, all under `platform.claude.com/docs/en/`, and the research file `docs/product/research/ai-code-corpus-and-drawing-checks.md`. I did not re-verify the research's own sources.

### A2.13 Permissions, licences, counsel and verification actions

These actions sit outside the code. They come from the research (sections 7.3, 8 and 9). The leader drafts the letters and requests, the owner holds the business relationships and the budget, and the owner's local session (L-027) does the browser work. The status is as of 2026-12-07. Each action unlocks something in this amendment.

| # | Action | Owner | Status | Unlocks |
| --- | --- | --- | --- | --- |
| 1 | Written permission (a one-page letter each) to store the free texts in a retrieval index and quote clauses: Dubai Municipality (Dubai Building Code, Al Sa'fat), Civil Defence at the Ministry of Interior (Fire and Life Safety Code), the Department of Municipalities and Transport in Abu Dhabi, the Abu Dhabi Public Health Centre (OSHAD-SF), DEWA and TDRA (research section 7.3) | Owner (relationships), leader drafts | Not started | The R1 corpus. `government_conditional` entries load only with a recorded permission |
| 2 | AI-use licences, requested in writing: NFPA, ACI, ASCE, BSI and IET, ICC and ASHRAE (research section 7.3). A single copy carries no AI or SaaS right, and no AI licence price was found | Owner (budget), leader requests quotes | Not started | Citations from the paid standards for classes (c) and (d), and Abu Dhabi base-code text (R2 or later) |
| 3 | Counsel review of retrieving and quoting government texts under UAE law, since the UAE has no text-and-data-mining exception for AI (research section 2, citing Chambers 2026), and of the PDPL position on the model transfer (GOV-16) | Owner appoints counsel | Not started | Confidence in action 1, and the residency basis for the assistant and hints |
| 4 | Verify in a real browser the pages that cloud fetches could not read (research section 9): the Dubai Building Code PDF (Parts A, F, H and the copyright page), the Fire and Life Safety Code and its edition, the DEWA circulars and electrical regulations, the Estidama page, the ADPHC legislation page, the NFPA and ACI terms on AI use and scraping, the Abu Dhabi DMT code page, SEWA, TDRA, and the Ajman, Umm Al Quwain and Fujairah sites | Owner's local session (L-027) | Not started | Closes the corpus-related UNVERIFIED items of A2.12 |
| 5 | Read the result tables of LED-BENCH and AEC-Bench before quoting per-model numbers (research section 9) | Leader | Not started | The evaluation set (AEC-Bench is a candidate) |
| 6 | Confirm the governing clause numbers for the smoke-detector and slab-thickness examples from the official text (research sections 4 and 8) | Owner's local session, with the licence holder's text | Not started | The first (c) and (d) catalogue entries |

The hint-schema decision of research section 8 (a citation field, validated against the corpus and not produced by the model) is made in H2, so it is not an open action.

## Amendment 3 — Owner question k is closed

**Date:** 2026-12-22. **Source:** L-055 k and RULINGS §8. The earlier text is kept as written; where it differs, this amendment applies.

- Where the model runs is not a constraint. No region approval is needed and no platform approval flag exists.
- The per-project switch defaults to on for commercial tenants.
- A tenant flagged `government` defaults to off and cannot switch on until GOV-12 and GOV-21 are verified and a ruling lifts the block.
- The processing statement, the data-classification gate, per-document exclusion and the guest terms stay.
