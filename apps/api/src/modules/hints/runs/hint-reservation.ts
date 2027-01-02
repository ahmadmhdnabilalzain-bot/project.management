/**
 * How long the money of a run stays set aside. A queued run waits for a worker, which the
 * assistant's short lifetime would not cover; a running one needs its timeout and a margin.
 */
export const QUEUED_RESERVATION_SECONDS = 60 * 60;
export const RUNNING_RESERVATION_SECONDS = 15 * 60;
