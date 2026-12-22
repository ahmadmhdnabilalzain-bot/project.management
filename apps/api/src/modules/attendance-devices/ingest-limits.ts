/** Ingest limits shared by the live endpoints and their switched-off stand-in, per minute. */

/** Per source address, before any database work. Many devices of a site may share one address. */
export const PRE_AUTH_REQUESTS_PER_ADDRESS_PER_MINUTE = 1_200;
/** Failed signatures per source address and device. */
export const FAILED_SIGNATURES_PER_MINUTE = 10;
