/**
 * A model for tests and demonstrations: it reads no meaning and calls nobody. A document holding
 * the marker `ZZ-DEFECT:<check id>` gets one hint for that check, so a planted defect is found and
 * a clean document gives none.
 */
import type { HintReviewPort } from './hint-review.port.js';

export const defectMarker = (checkId: string): string => `ZZ-DEFECT:${checkId}`;

export function createFakeReviewAdapter(): HintReviewPort {
  return {
    modelId: 'fake',
    processingLocation: 'in_process',
    pricing: { input: 1_000_000, output: 5_000_000 },
    reviewHints: ({ document, checks }) => {
      const text = Buffer.from(document).toString('latin1');
      const found = checks.filter((check) => text.includes(defectMarker(check.id)));
      return Promise.resolve({
        candidates: found.map((check) => ({
          checkId: check.id,
          category: 'other',
          message: `Possible issue: ${check.title}`,
          sheetRef: null,
          confidence: 'medium',
          clauseIds: check.clauses.map((clause) => clause.clauseId),
        })),
        usage: { inputTokens: Math.ceil(document.length / 4), outputTokens: 100 * found.length },
      });
    },
  };
}
