/**
 * Which hand-off of a document between companies is a transmittal (design 02 §2.8, U-43). A move
 * inside one company is none.
 */
export const HAND_OFF_TRIGGERS = ['submit', 'forward', 'return', 'issue_for_construction'] as const;
export type HandOffTrigger = (typeof HAND_OFF_TRIGGERS)[number];

export const TRANSMITTAL_PURPOSES = [
  'for_information',
  'for_approval',
  'for_construction',
  'for_record',
] as const;
export type TransmittalPurpose = (typeof TRANSMITTAL_PURPOSES)[number];

export const PURPOSE_OF: Readonly<Record<HandOffTrigger, TransmittalPurpose>> = {
  submit: 'for_approval',
  forward: 'for_approval',
  return: 'for_information',
  issue_for_construction: 'for_construction',
};

export interface HandOff {
  readonly trigger: HandOffTrigger;
  readonly fromOrgId: string;
  readonly toOrgId: string;
}

const between = (trigger: HandOffTrigger, fromOrgId: string, toOrgId: string): HandOff | null =>
  fromOrgId === toOrgId ? null : { trigger, fromOrgId, toOrgId };

export function openedHandOff(step: {
  readonly submitterOrgId: string;
  /** The company of the step decided before this one; null for the first step of a round. */
  readonly previousStepOrgId: string | null;
  readonly openedOrgId: string;
}): HandOff | null {
  const { submitterOrgId, previousStepOrgId, openedOrgId } = step;
  if (previousStepOrgId === null) return between('submit', submitterOrgId, openedOrgId);
  const trigger = openedOrgId === submitterOrgId ? 'return' : 'forward';
  return between(trigger, previousStepOrgId, openedOrgId);
}

/** A decision that ends the round or asks for a new one: back to who sent it and who wrote it. */
export function returnHandOffs(decision: {
  readonly submitterOrgId: string;
  /** The company that sent the document to the deciding step. */
  readonly senderOrgId: string;
  readonly decidingOrgId: string;
}): HandOff[] {
  const { submitterOrgId, senderOrgId, decidingOrgId } = decision;
  return [...new Set([senderOrgId, submitterOrgId])].flatMap(
    (toOrgId) => between('return', decidingOrgId, toOrgId) ?? [],
  );
}

/** Unique per hand-off, so that the same one cannot make two transmittals. */
export function autoKeyOf(handOff: {
  readonly trigger: HandOffTrigger;
  /** The revision or baseline set that was passed on. */
  readonly subjectId: string;
  readonly cycle: number;
  /** The step that opened, `end` for the end of a round, `0` for an issue for construction. */
  readonly stepRef: string;
  readonly recipientOrgId: string;
}): string {
  const { trigger, subjectId, cycle, stepRef, recipientOrgId } = handOff;
  return [trigger, subjectId, cycle, stepRef, recipientOrgId].join(':');
}
