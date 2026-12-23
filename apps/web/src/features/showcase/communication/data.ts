/** The example data of the communication screens, read once through zod schemas. */
import project from 'demo-seed:01-project.yaml';
import parties from 'demo-seed:02-parties.yaml';
import records from 'demo-seed:03-documents-submittals-rfis.yaml';
import operations from 'demo-seed:04-operations.yaml';
import permits from 'demo-seed:05-money-and-permits.yaml';
import staff from 'demo-seed:07-provisional-staff-documents.yaml';
import handover from 'demo-seed:18-provisional-handover.yaml';
import decisions from 'demo-seed:19-provisional-decisions.yaml';
import exchange from 'demo-seed:24-provisional-document-exchange.yaml';
import calendar from 'demo-seed:27-provisional-calendar.yaml';
import own from 'demo-seed:30-provisional-letters.yaml';
import { uaeToday, useSeed } from '../seed';
import { onWorkingDays } from '../working-days';
import { ownSchema } from './own-schema';
import {
  calendarSchema,
  decisionsSchema,
  exchangeSchema,
  handoverSchema,
  operationsSchema,
  partiesSchema,
  permitsSchema,
  projectSchema,
  recordsSchema,
  staffSchema,
} from './schemas';

/** Offices are shut at the weekend and the site on Sunday: nothing falls due or happens then. */
const office = (file: unknown) => onWorkingDays(file, uaeToday(), 'office');
const rfiDays = office(records);
const siteDays = onWorkingDays(operations, uaeToday(), 'site');
const decisionDays = office(decisions);
const sentDays = office(exchange);
const letterDays = office(own);

const parseProject = (v: unknown) => projectSchema.parse(v).project;
const parseParties = (v: unknown) => partiesSchema.parse(v);
const parseRecords = (v: unknown) => recordsSchema.parse(v);
const parseOperations = (v: unknown) => operationsSchema.parse(v);
const parsePermits = (v: unknown) => permitsSchema.parse(v);
const parseStaff = (v: unknown) => staffSchema.parse(v).provisional_staff_documents;
const parseHandover = (v: unknown) => handoverSchema.parse(v).provisional_handover;
const parseDecisions = (v: unknown) => decisionsSchema.parse(v).provisional_decisions.decisions;
const parseExchange = (v: unknown) =>
  exchangeSchema.parse(v).provisional_document_exchange.transmittals;
const parseCalendar = (v: unknown) => calendarSchema.parse(v).provisional_calendar;
const parseOwn = (v: unknown) => ownSchema.parse(v);

export const useProject = () => useSeed(project, parseProject);
export const useParties = () => useSeed(parties, parseParties);
export const useRecords = () => useSeed(rfiDays, parseRecords);
export const useOperations = () => useSeed(siteDays, parseOperations);
export const usePermits = () => useSeed(permits, parsePermits);
export const useStaffDocuments = () => useSeed(staff, parseStaff);
export const useHandover = () => useSeed(handover, parseHandover);
export const useDecisions = () => useSeed(decisionDays, parseDecisions);
export const useTransmittals = () => useSeed(sentDays, parseExchange);
export const useCalendarData = () => useSeed(calendar, parseCalendar);
export const useOwn = () => useSeed(letterDays, parseOwn);
