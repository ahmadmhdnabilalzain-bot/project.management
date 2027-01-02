/**
 * Which time limits of the rule packs an incident starts (incident design §2). The limits, their
 * sources and their marks are pack data (`authority.clock.*`). The one judgement made here is
 * which clock events a class of incident raises. The laws do not define those classes, so this
 * table is NOT confirmed by a professional, and it errs towards naming a deadline.
 */
import { type EmirateCode, type Jurisdiction } from '../jurisdiction.js';
import type { RuleRegistry } from '../registry.js';
import type { IsoDate } from '../dates.js';
import { clockEntrySchema, type ClockEntry } from './clock-entry.js';
import type { AUTHORITY_AREAS } from './requirement-entry.js';

type ClockEvent = ClockEntry['event'];

/** The classes of the incident record (`@pm/contracts`), held equal to it by a test there. */
export type NotifiableClass =
  | 'near_miss'
  | 'dangerous_occurrence'
  | 'property_damage'
  | 'environmental'
  | 'first_aid'
  | 'medical_treatment'
  | 'restricted_work'
  | 'lost_time'
  | 'fatality';

const EVENTS_OF_CLASS: Record<NotifiableClass, readonly ClockEvent[]> = {
  fatality: ['death', 'serious_incident', 'work_injury', 'accident'],
  lost_time: ['serious_incident', 'work_injury', 'accident'],
  restricted_work: ['work_injury', 'accident'],
  medical_treatment: ['work_injury', 'accident'],
  first_aid: [],
  dangerous_occurrence: ['dangerous_occurrence', 'accident'],
  property_damage: ['accident'],
  near_miss: [],
  environmental: [],
};

export interface IncidentFacts {
  /** The class of the event and of each injured person. */
  readonly classes: readonly NotifiableClass[];
  /** Whether something happened that is a dangerous occurrence, whoever was hurt. */
  readonly dangerousOccurrence: boolean;
  readonly emirate: EmirateCode;
  /** The authority below the emirate that permits the plot, when there is one. */
  readonly authorityArea: (typeof AUTHORITY_AREAS)[number] | null;
  readonly at: IsoDate;
}

export interface IncidentClock {
  readonly ruleKey: string;
  readonly pack: { readonly id: string; readonly version: string };
  readonly source: { readonly title: string; readonly url: string };
  readonly entry: ClockEntry;
}

export function incidentClocks(registry: RuleRegistry, facts: IncidentFacts): IncidentClock[] {
  const events = new Set(facts.classes.flatMap((one) => EVENTS_OF_CLASS[one]));
  if (facts.dangerousOccurrence) {
    for (const event of EVENTS_OF_CLASS.dangerous_occurrence) events.add(event);
  }
  if (events.size === 0) return [];
  const jurisdiction: Jurisdiction = { level: 'emirate', emirate: facts.emirate };
  return registry.list('authority.clock', { jurisdiction, at: facts.at }).flatMap((rule) => {
    if (rule.value.type !== 'parameters') return [];
    const entry = clockEntrySchema.parse(rule.value.value);
    const here = entry.authorityArea === null || entry.authorityArea === facts.authorityArea;
    if (!here || !events.has(entry.event)) return [];
    return [
      {
        ruleKey: rule.key,
        pack: { id: rule.pack.pack_id, version: rule.pack.version },
        source: { title: rule.source.title, url: rule.source.url },
        entry,
      },
    ];
  });
}
