/** The closed sets of the extension of time record (design variations-and-deviations §6). */

export const EOT_STATUSES = [
  'draft',
  'notice_served',
  'submitted',
  'under_assessment',
  'determined',
  'awaiting_owner',
  'accepted',
  'rejected',
  'returned',
  'withdrawn',
] as const;
export type EotStatus = (typeof EOT_STATUSES)[number];

export const EOT_NEUTRAL_CAUSES = ['weather', 'force_majeure', 'other'] as const;
export type EotNeutralCause = (typeof EOT_NEUTRAL_CAUSES)[number];

export const EOT_LINK_RELATIONS = ['results_from', 'supports'] as const;
export type EotLinkRelation = (typeof EOT_LINK_RELATIONS)[number];

/** What the caller may do with a claim as it stands. The web draws its buttons from this. */
export const EOT_ACTIONS = ['edit', 'submit', 'withdraw'] as const;
export type EotAction = (typeof EOT_ACTIONS)[number];
