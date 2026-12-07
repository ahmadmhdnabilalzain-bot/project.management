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
