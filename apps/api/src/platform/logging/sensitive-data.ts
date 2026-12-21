/**
 * Compatibility re-export. The classifier and scrubbers live in `platform/redaction`
 * (ADR-0018 slice 1) so logs and telemetry share one implementation. Import from
 * `platform/redaction` in new code.
 */
export * from '../redaction/sensitive-data.js';
