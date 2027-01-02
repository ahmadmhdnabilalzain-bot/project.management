import { BlockersWidgetCard } from './blockers-widget-card';
import { ClaimStatusWidgetCard } from './claim-status-widget-card';
import { LatestMinutesWidgetCard } from './latest-minutes-widget-card';
import { HandoverPrerequisitesCard } from './handover-prerequisites-card';
import { OrganisationWidgetCard } from './organisation-widget-card';
import { NocWidgetCard } from './noc-widget-card';
import { MeetingsWidgetCard } from './meetings-widget-card';
import { VariationsWidgetCard } from './variations-widget-card';

/** The cards that are a short list of records, by widget id. */
const BRIEF_CARDS = {
  W12: NocWidgetCard,
  W34: HandoverPrerequisitesCard,
  W40: OrganisationWidgetCard,
  W14: ClaimStatusWidgetCard,
  W15: VariationsWidgetCard,
  W22: MeetingsWidgetCard,
  W35: BlockersWidgetCard,
  W43: LatestMinutesWidgetCard,
} as const;

export const briefCardOf = (id: string) =>
  Object.hasOwn(BRIEF_CARDS, id) ? BRIEF_CARDS[id as keyof typeof BRIEF_CARDS] : undefined;
