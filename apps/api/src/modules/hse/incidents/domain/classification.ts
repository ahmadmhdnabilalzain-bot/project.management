/** The class of an event follows its gravest case (design 04-hse-incidents §3.3). */
import { INJURY_CLASSES, type IncidentClass, type InjuryClass } from '@pm/contracts';

const rank = (one: InjuryClass): number => INJURY_CLASSES.indexOf(one);

export const gravestInjury = (cases: readonly InjuryClass[]): InjuryClass | null =>
  cases.reduce<InjuryClass | null>(
    (worst, one) => (worst === null || rank(one) > rank(worst) ? one : worst),
    null,
  );

/** With injured persons the event has their gravest class; without, a class that hurt nobody. */
export function classFits(event: IncidentClass, cases: readonly InjuryClass[]): boolean {
  const gravest = gravestInjury(cases);
  return gravest === null
    ? !(INJURY_CLASSES as readonly string[]).includes(event)
    : event === gravest;
}

/** These are investigated in full and reviewed by the consultant (design §4.2). */
export const isSerious = (one: IncidentClass): boolean =>
  one === 'lost_time' || one === 'fatality' || one === 'dangerous_occurrence';
