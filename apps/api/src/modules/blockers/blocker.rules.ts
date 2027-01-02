import { disciplineKey } from '@pm/policy';
import { createHash } from 'node:crypto';
import { BLOCKER_CAUSE_BY_PARTY_TYPE, PARTY_TYPES } from '@pm/contracts';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import { referenceInvalid } from './blocker.errors.js';
import type { RaiseBlocker } from './blocker.model.js';
import type { ProjectMember, SourceKey } from './blocker.repository.js';

/** Today's calendar date in the Emirates, `YYYY-MM-DD`: `neededBy` is a Dubai date. */
export function dubaiDate(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(instant);
}

/**
 * The appointment a blocker is raised against. An organisation with two takes the first in
 * catalogue order. `hasLogin` is false only when every appointment is record-only.
 */
export function blockingAppointment(
  members: readonly ProjectMember[],
  organisationId: string,
): { readonly member: ProjectMember; readonly hasLogin: boolean } | undefined {
  const appointments = members
    .filter((member) => member.organisationId === organisationId)
    .sort((a, b) => PARTY_TYPES.indexOf(a.partyType) - PARTY_TYPES.indexOf(b.partyType));
  const member = appointments[0];
  if (member === undefined) return undefined;
  return { member, hasLogin: appointments.some((one) => one.accessMode === 'user') };
}

/** Cause class by the blocking party's type (design section 2.2a). Never `neutral`. */
export function causeOf(blocking: ProjectMember) {
  const byType = BLOCKER_CAUSE_BY_PARTY_TYPE[blocking.partyType];
  const causeAuthorityKind = byType === 'authority' ? blocking.authorityKind : null;
  // An authority with no recorded kind cannot carry the class, so it waits for a correction.
  const causeClass = byType === 'authority' && causeAuthorityKind === null ? 'unknown' : byType;
  return { causeClass, causeAuthorityKind };
}

/**
 * SHA-256 of everything a raise can send, in a fixed order, with absent fields as `null`. Stored
 * at create, so later edits of the blocker do not turn a genuine replay into a refusal.
 */
export function raiseFingerprint(
  input: RaiseBlocker,
  keyOf: (discipline: string) => string = disciplineKey,
): string {
  const { source } = input;
  const content = [
    input.blockedOrgId,
    input.blockingOrgId,
    input.reasonCategory,
    input.titleEn,
    input.titleAr,
    input.description,
    input.lang,
    input.locationId,
    input.wbsNodeId,
    input.neededBy,
    input.impactLevel,
    input.crewIdleCount,
    input.estimatedDelayDays,
    input.hasCost ?? false,
    source.kind,
    source.refType,
    source.refId,
    // Appended only when sent, so a fingerprint stored before the field existed still matches.
    ...(input.discipline === undefined ? [] : [keyOf(input.discipline)]),
    ...(input.tradeId === undefined ? [] : [`trade:${input.tradeId}`]),
  ].map((value) => value ?? null);
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/** Records made before codes were written in upper case hold the fingerprint of the code as typed. */
export const isSameRaise = (stored: string | null, input: RaiseBlocker): boolean =>
  stored === raiseFingerprint(input) || stored === raiseFingerprint(input, (typed) => typed);

/** The advisory lock of a source key. The order of the key's fields is part of the name. */
export function sourceLock(projectId: string, key: SourceKey): string {
  return `blocker.source:${projectId}:${Object.values(key).join(':')}`;
}

/** The columns that come straight from the request. */
export function newRow(input: RaiseBlocker, blockingOrgId: string) {
  const { source } = input;
  return {
    blockedOrgId: input.blockedOrgId,
    blockingOrgId,
    reasonCategory: input.reasonCategory,
    titleEn: input.titleEn ?? null,
    titleAr: input.titleAr ?? null,
    description: input.description ?? null,
    lang: input.lang ?? null,
    locationId: input.locationId ?? null,
    wbsNodeId: input.wbsNodeId ?? null,
    impactLevel: input.impactLevel,
    crewIdleCount: input.crewIdleCount ?? null,
    estimatedDelayDays: input.estimatedDelayDays?.toFixed(1) ?? null,
    neededBy: input.neededBy,
    hasCost: input.hasCost ?? false,
    sourceKind: source.kind,
    sourceRefType: source.refType ?? null,
    sourceRefId: source.refId ?? null,
    clientId: input.clientId ?? null,
    clientFingerprint: input.clientId === undefined ? null : raiseFingerprint(input),
  };
}

/** A `clientId` used on another project is invisible here; the index still refuses it. */
export async function insertGuarded<T>(insert: () => Promise<T>): Promise<T> {
  try {
    return await insert();
  } catch (error) {
    if (isUniqueViolation(error, 'blockers_client_uq')) throw referenceInvalid('clientId');
    throw error;
  }
}
