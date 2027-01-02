/** The status a stored permit reads as at an instant. */
import type { PtwStatus } from '@pm/contracts';
import { effectiveStatus, type Timed } from './domain/lifecycle.js';
import type { StoredPermit } from './permit.repository.js';

/** The columns the clock reads, of a stored row with or without its place. */
type Row = Pick<StoredPermit, 'status' | 'validFrom' | 'validTo' | 'stopStands'>;

export const timed = (permit: Row): Timed & { readonly validFrom: Date } => ({
  status: permit.status as PtwStatus,
  validFrom: permit.validFrom,
  validTo: permit.validTo,
  stopStands: permit.stopStands,
});

export const statusOf = (permit: Row, now: Date): PtwStatus => effectiveStatus(timed(permit), now);
