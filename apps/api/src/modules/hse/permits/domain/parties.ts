/**
 * What a company's place on the project allows with another company's permit (leader's rulings on
 * M08): who reads the whole of it, and who lifts a stop. The database repeats the second rule
 * (`ptw_permit_stop_lifts`), so that it does not depend on this code alone.
 */
import { partyClassOf, type PartyClass, type PartyType } from '@pm/contracts';

export interface Viewer {
  readonly orgId: string;
  /** Absent when the session names none: such a viewer oversees nothing. */
  readonly partyTypeId?: string | undefined;
}

/** One appointment of a company on the project; a company may hold several. */
export interface Appointment {
  readonly partyType: string;
  readonly status: string;
}

const classOf = (partyType: string | undefined): PartyClass | undefined =>
  partyType === undefined ? undefined : partyClassOf(partyType as PartyType);

/** The client side and the consultants oversee the whole project. */
const OVERSEERS: ReadonlySet<PartyClass | undefined> = new Set(['developer', 'consultant']);
const CONTRACTING: ReadonlySet<PartyClass | undefined> = new Set(['contractor', 'subcontractor']);

/** Anyone else reads only what its own safety needs: number, kind, place, time, state, holder. */
export const seesWhole = (viewer: Viewer, ownerOrgId: string): boolean =>
  viewer.orgId === ownerOrgId || OVERSEERS.has(classOf(viewer.partyTypeId));

/**
 * The company that stopped the work lifts its stop. A consultant also lifts the stop of a
 * contractor, and of any company that is no longer active on the project.
 */
export function mayLift(
  viewer: Viewer,
  stopperOrgId: string,
  stopper: readonly Appointment[],
): boolean {
  if (viewer.orgId === stopperOrgId) return true;
  if (classOf(viewer.partyTypeId) !== 'consultant') return false;
  const active = stopper.filter((appointment) => appointment.status === 'active');
  return active.every((appointment) => CONTRACTING.has(classOf(appointment.partyType)));
}

/**
 * The client side and the consultants put their own stop on work a contractor has stopped, so
 * that the contractor lifting its stop does not lift theirs. Never the other way round.
 */
export function mayTakeOverStop(
  viewer: Viewer,
  stopperOrgId: string,
  stopper: readonly Appointment[],
): boolean {
  if (viewer.orgId === stopperOrgId || !OVERSEERS.has(classOf(viewer.partyTypeId))) return false;
  const active = stopper.filter((appointment) => appointment.status === 'active');
  return active.every((appointment) => CONTRACTING.has(classOf(appointment.partyType)));
}
