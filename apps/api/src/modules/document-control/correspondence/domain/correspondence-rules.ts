/**
 * What may happen to an instruction, letter or memo, and what is late
 * (`docs/design/correspondence.md` §3 and §4).
 */
import {
  CORRESPONDENCE_KINDS,
  type CorrespondenceAction,
  type CorrespondenceKind,
  type CorrespondenceState,
  isInstruction,
  type PartyType,
} from '@pm/contracts';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';

export interface CorrespondencePosition {
  readonly state: CorrespondenceState;
  readonly kind: CorrespondenceKind;
  readonly effectStated: boolean;
}

export interface CorrespondenceRights {
  /** The writer's company: change a draft. */
  readonly mayEdit: boolean;
  /** The writer's company: send, close and withdraw. */
  readonly maySend: boolean;
  /** The recipient's company: confirm receipt and state the effect. */
  readonly mayAcknowledge: boolean;
  /** The recipient's company: write a record that answers this one. */
  readonly mayReply: boolean;
}

interface Rule {
  readonly right: keyof CorrespondenceRights;
  readonly from: readonly CorrespondenceState[];
}

export const CORRESPONDENCE_RULES: Readonly<Record<CorrespondenceAction, Rule>> = {
  edit: { right: 'mayEdit', from: ['draft'] },
  send: { right: 'maySend', from: ['draft'] },
  acknowledge: { right: 'mayAcknowledge', from: ['sent'] },
  stateEffect: { right: 'mayAcknowledge', from: ['acknowledged', 'replied'] },
  reply: { right: 'mayReply', from: ['sent', 'acknowledged', 'replied'] },
  close: { right: 'maySend', from: ['acknowledged', 'replied'] },
  void: { right: 'maySend', from: ['sent'] },
};

export function stateAllows(action: CorrespondenceAction, at: CorrespondencePosition): boolean {
  if (action === 'stateEffect' && (!isInstruction(at.kind) || at.effectStated)) return false;
  // Closed is final, so an instruction closes only once its effect on cost and time is on record.
  if (action === 'close' && isInstruction(at.kind) && !at.effectStated) return false;
  return CORRESPONDENCE_RULES[action].from.includes(at.state);
}

export function actionsFor(
  at: CorrespondencePosition,
  rights: CorrespondenceRights,
): CorrespondenceAction[] {
  return (Object.keys(CORRESPONDENCE_RULES) as CorrespondenceAction[]).filter(
    (action) => rights[CORRESPONDENCE_RULES[action].right] && stateAllows(action, at),
  );
}

export const isAcknowledgementLate = (
  state: CorrespondenceState,
  acknowledgeBy: string | null,
  now: Date,
): boolean => state === 'sent' && acknowledgeBy !== null && acknowledgeBy < dubaiDateOf(now);

export const isReplyLate = (
  state: CorrespondenceState,
  replyBy: string | null,
  now: Date,
): boolean =>
  (state === 'sent' || state === 'acknowledged') && replyBy !== null && replyBy < dubaiDateOf(now);

/** The consultants instruct; the developer does not (design §1). */
const INSTRUCTS: ReadonlySet<string> = new Set<PartyType>([
  'pmc',
  'lead_consultant',
  'supervision_consultant',
  'mep_consultant',
]);

const INSTRUCTED: ReadonlySet<string> = new Set<PartyType>([
  'main_contractor',
  'enabling_contractor',
]);

/** The kinds a company writes, by the parts it plays on the project. */
export const kindsOf = (partyTypes: readonly string[]): CorrespondenceKind[] =>
  partyTypes.some((type) => INSTRUCTS.has(type))
    ? [...CORRESPONDENCE_KINDS]
    : CORRESPONDENCE_KINDS.filter((kind) => !isInstruction(kind));

export const mayReceiveInstruction = (partyTypes: readonly string[]): boolean =>
  partyTypes.some((type) => INSTRUCTED.has(type));
