/** The records with their dates and names, ready for a screen. */
import parties from 'demo-seed:02-parties.yaml';
import project from 'demo-seed:01-project.yaml';
import documents from 'demo-seed:03-documents-submittals-rfis.yaml';
import operations from 'demo-seed:04-operations.yaml';
import money from 'demo-seed:05-money-and-permits.yaml';
import emergency from 'demo-seed:13-provisional-emergency.yaml';
import quality from 'demo-seed:22-provisional-quality.yaml';
import safety from 'demo-seed:28-provisional-safety.yaml';
import { useMemo } from 'react';
import { uaeToday, useSeed } from '../seed';
import {
  parseContracts,
  parseDocuments,
  parseEmergency,
  parseNames,
  parseOperations,
  parseProject,
  parseQuality,
  parseSafety,
} from './records';
import type { Inspection } from './types';
import {
  inspectionsOnWorkingDays,
  qualityOnWorkingDays,
  safetyOnWorkingDays,
} from './working-days';

export function useQuality() {
  const file = useSeed(quality, parseQuality);
  const nine = useSeed(operations, parseOperations);
  return useMemo(() => {
    const today = uaeToday();
    const moved = qualityOnWorkingDays(file, today);
    const existing = new Map(moved.register.existing.map((each) => [each.inspection, each]));
    const earlier = nine.flatMap((inspection): Inspection[] => {
      const detail = existing.get(inspection.id);
      const kind = inspection.id.startsWith('mir-') ? 'material' : 'work';
      return detail ? [{ ...detail, ...inspection, kind }] : [];
    });
    const inspections = inspectionsOnWorkingDays(
      [...earlier, ...moved.register.inspections],
      today,
    ).sort((a, b) => (b.scheduled_day ?? b.requested_day) - (a.scheduled_day ?? a.requested_day));
    const ncrs = [...moved.ncrs].sort((a, b) => b.ref.localeCompare(a.ref));
    return { ...moved.register, ncrs, ncr_costs: moved.ncr_costs, inspections };
  }, [file, nine]);
}

export function useSafety() {
  const file = useSeed(safety, parseSafety);
  return useMemo(() => safetyOnWorkingDays(file, uaeToday()), [file]);
}

export const useEmergency = () => useSeed(emergency, parseEmergency);
export const useContracts = () => useSeed(money, parseContracts);

export function useNames() {
  const who = useSeed(parties, parseNames);
  const work = useSeed(project, parseProject);
  const drawings = useSeed(documents, parseDocuments);
  return useMemo(() => {
    const companies = new Map(who.companies.map((c) => [c.id, c.name]));
    const people = new Map(who.personas.map((p) => [p.id, p.name]));
    const packages = new Map(work.work_packages.map((p) => [p.id, p.name]));
    const sheets = new Map(drawings.documents.map((d) => [d.id, `${d.number} ${d.title}`]));
    const submittals = new Map(drawings.submittals.map((s) => [s.id, `${s.number} ${s.title}`]));
    return {
      company: (id: string) => companies.get(id) ?? id,
      person: (id: string) => people.get(id) ?? id,
      workPackage: (id: string) => packages.get(id) ?? id,
      /** `documents:<id>` as its number and title. */
      drawing: (ref: string) => sheets.get(ref.replace('documents:', '')) ?? ref,
      /** `submittals:<id>` as its number and title. */
      submittal: (ref: string) => submittals.get(ref.replace('submittals:', '')) ?? ref,
    };
  }, [who, work, drawings]);
}
