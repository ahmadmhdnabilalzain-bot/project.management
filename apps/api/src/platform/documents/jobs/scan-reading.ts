import { arabicReadingProblem, createPageRecognizer, recognitionProblem } from '../ocr/index.js';
import type { DeferredDocumentJobs } from './deferred-document-jobs.js';
import { DOCUMENT_OCR_CONSUMER } from './document-ocr.consumer.js';

/**
 * Gives the document jobs their reader of scans, and answers which jobs this server must leave in
 * the queue. A program that is not installed stops the start. One that loses Arabic does not: no
 * scan is sent to be read, and those already waiting spend no attempt.
 */
export async function bindScanReading(
  tesseractPath: string | null,
  documents: Pick<DeferredDocumentJobs, 'bindRecognizer'> | undefined,
  logger: { error(fields: object, message: string): void },
): Promise<ReadonlySet<string>> {
  if (tesseractPath === null) return new Set();
  const missing = await recognitionProblem(tesseractPath);
  if (missing !== null) throw new Error(missing);
  const unread = await arabicReadingProblem(tesseractPath);
  if (unread !== null) {
    logger.error({ code: 'SCANS_NOT_READ', held: [DOCUMENT_OCR_CONSUMER] }, unread);
    return new Set([DOCUMENT_OCR_CONSUMER]);
  }
  documents?.bindRecognizer(createPageRecognizer({ tesseractPath }));
  return new Set();
}
