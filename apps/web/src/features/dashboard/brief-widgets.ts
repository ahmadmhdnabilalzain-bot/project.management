import { BlockersWidgetCard } from './blockers-widget-card';
import { ClaimStatusWidgetCard } from './claim-status-widget-card';
import { LabourWidgetCard } from './labour-widget-card';
import { MeetingsWidgetCard } from './meetings-widget-card';

/** The cards with a component of their own, by widget id. */
const BRIEF_CARDS = {
  W14: ClaimStatusWidgetCard,
  W19: LabourWidgetCard,
  W22: MeetingsWidgetCard,
  W35: BlockersWidgetCard,
} as const;

export const briefCardOf = (id: string) =>
  Object.hasOwn(BRIEF_CARDS, id) ? BRIEF_CARDS[id as keyof typeof BRIEF_CARDS] : undefined;
