/** The closed lists of an incident report (design 04-hse-incidents §3.3 and §3.4). */

/** The classes of an injured person, from the lightest to the gravest. */
export const INJURY_CLASSES = [
  'first_aid',
  'medical_treatment',
  'restricted_work',
  'lost_time',
  'fatality',
] as const;
export type InjuryClass = (typeof INJURY_CLASSES)[number];

/** The classes of an event that hurt nobody. */
export const NO_INJURY_CLASSES = [
  'near_miss',
  'dangerous_occurrence',
  'property_damage',
  'environmental',
] as const;

export const INCIDENT_CLASSES = [...NO_INJURY_CLASSES, ...INJURY_CLASSES] as const;
export type IncidentClass = (typeof INCIDENT_CLASSES)[number];

/** The reporter's own view, before anybody classified the event. */
export const REPORTED_KINDS = [
  'injury',
  'near_miss',
  'property_damage',
  'fire_or_explosion',
  'environmental',
  'other',
] as const;
export type ReportedKind = (typeof REPORTED_KINDS)[number];

export const OCCURRENCE_TYPES = [
  'fire',
  'explosion',
  'structural_collapse',
  'scaffold_collapse',
  'crane_or_machinery_failure',
  'electrical',
  'gas_release',
  'falling_object',
  'vehicle',
  'other',
] as const;
export type OccurrenceType = (typeof OCCURRENCE_TYPES)[number];

/** What could reasonably have happened: it gives a near miss its weight. */
export const POTENTIAL_SEVERITIES = ['minor', 'major', 'critical'] as const;
export type PotentialSeverity = (typeof POTENTIAL_SEVERITIES)[number];

export const INCIDENT_STATUSES = [
  'reported',
  'classified',
  'investigating',
  'actions_open',
  'closed',
  'void',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_LIMITS = {
  summary: 2_000,
  action: 1_000,
  crewLabel: 100,
  cases: 20,
  immediateActions: 10,
  page: 100,
  /** Places or work packages offered to a report, as on a permit. */
  choices: 500,
} as const;
