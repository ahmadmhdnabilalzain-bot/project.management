/** What production asks about the virus scanner; nothing connects to it at start-up. */
export const TEST_SCANNER = { ATTACHMENT_SCANNER: 'clamav', CLAMAV_HOST: 'clamav' } as const;

/** The identity a worker with a scanner reads files with (that of the document jobs). */
export const TEST_SCAN_READER = {
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'files',
  S3_DOCUMENT_ACCESS_KEY_ID: 'documents',
  S3_DOCUMENT_SECRET_ACCESS_KEY: 'documents-secret-value',
} as const;

/** With the identity that removes infected files and sweeps orphans. */
export const TEST_SCAN_STORAGE = {
  ...TEST_SCAN_READER,
  S3_ACCESS_KEY_ID: 'sweeper',
  S3_SECRET_ACCESS_KEY: 'sweeper-secret-value',
} as const;
