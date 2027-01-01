/**
 * The only way the hints reach a model (ADR-0008 D6). A run has no tools and no retrieval: it gets
 * the file, the checks and the clauses, and answers with candidates that are all untrusted.
 */
import type { Clause } from '../corpus/code-corpus.port.js';

export interface HintCheck {
  readonly id: string;
  readonly title: string;
  readonly clauses: readonly Clause[];
}

export interface HintReviewRequest {
  readonly document: Uint8Array;
  readonly checks: readonly HintCheck[];
  readonly signal: AbortSignal;
}

export interface HintReviewReply {
  /** Unparsed on purpose: the validator is the only way in. */
  readonly candidates: readonly unknown[];
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface HintReviewPort {
  readonly modelId: string;
  /** `in_process` sends nothing anywhere. The gates refuse `external`: no decision allows it yet. */
  readonly processingLocation: 'in_process' | 'external';
  /** Micro-US-dollars per million tokens. */
  readonly pricing: { readonly input: number; readonly output: number };
  reviewHints(request: HintReviewRequest): Promise<HintReviewReply>;
}
