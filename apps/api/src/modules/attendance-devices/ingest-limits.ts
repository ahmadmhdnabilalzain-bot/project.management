/** Ingest limits shared by the live endpoints and their switched-off stand-in, per minute. */

/** Per source address, before any database work. Many devices of a site may share one address. */
export const PRE_AUTH_REQUESTS_PER_ADDRESS_PER_MINUTE = 1_200;
/** Failed signatures per source address and device. */
export const FAILED_SIGNATURES_PER_MINUTE = 10;
/** A gate says it is alive every few minutes. Its own budget: never the one its swipes use. */
export const HEARTBEATS_PER_MINUTE = 6;
/** Rejected scans kept for one device, over its whole life: far more than a restarted counter needs. */
export const MAX_REJECTED_SCANS_PER_DEVICE = 10_000;
