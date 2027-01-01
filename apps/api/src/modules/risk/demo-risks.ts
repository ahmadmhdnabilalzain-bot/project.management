/** The risks of the demo project: invented, and a different register for each company. */
export interface DemoRisk {
  /** Demo company reference of the owner. */
  readonly owner: string;
  readonly title: string;
  readonly category: 'design' | 'procurement' | 'construction' | 'safety' | 'authority';
  readonly probability: number;
  readonly impact: number;
  readonly mitigation: string;
  /** Companies that are shown the risk. */
  readonly sharedWith?: readonly string[];
  /** Whole fils, for the owner's eyes only. */
  readonly cost?: { readonly impactMinor: number; readonly contingencyMinor: number };
  /** Set when the risk has passed. */
  readonly closeNote?: string;
}

export const DEMO_RISKS: readonly DemoRisk[] = [
  {
    owner: 'gc-ironbark',
    title: 'Curtain wall glass may arrive after the level 12 slab is ready',
    category: 'procurement',
    probability: 4,
    impact: 4,
    mitigation: 'Production slot confirmed in writing; a second supplier priced.',
    sharedWith: ['dev-cedar-plateau', 'sup-keystone'],
    cost: { impactMinor: 42_000_000, contingencyMinor: 15_000_000 },
  },
  {
    owner: 'gc-ironbark',
    title: 'Dewatering may not hold the water table during the pit works',
    category: 'construction',
    probability: 2,
    impact: 5,
    mitigation: 'Standby pump on site and daily readings.',
    cost: { impactMinor: 18_500_000, contingencyMinor: 6_000_000 },
    closeNote: 'Pit works finished above the water table.',
  },
  {
    owner: 'sup-keystone',
    title: 'Fire stopping details are not yet coordinated with the services drawings',
    category: 'design',
    probability: 3,
    impact: 4,
    mitigation: 'Coordination workshop every week until the shop drawings are approved.',
    sharedWith: ['dev-cedar-plateau', 'gc-ironbark'],
  },
  {
    owner: 'dev-cedar-plateau',
    title: 'The authority may ask for a second traffic study before completion',
    category: 'authority',
    probability: 2,
    impact: 4,
    mitigation: 'Early meeting with the authority; consultant briefed.',
    cost: { impactMinor: 25_000_000, contingencyMinor: 25_000_000 },
  },
];
