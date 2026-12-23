/** The site records of the example data, checked. Days are whole days from today. */
import dailySeed from 'demo-seed:29-provisional-daily-reports.yaml';
import programmeSeed from 'demo-seed:16-provisional-programme.yaml';
import projectSeed from 'demo-seed:01-project.yaml';
import partiesSeed from 'demo-seed:02-parties.yaml';
import operationsSeed from 'demo-seed:04-operations.yaml';
import weatherSeed from 'demo-seed:26-provisional-site-weather.yaml';
import { z } from 'zod';
import { useSeed } from '../seed';

const day = z.number().int();
const text = z.string();

const projectSchema = z.object({
  project: z.object({ start_day: day, handover_day: day }),
  work_packages: z.array(
    z.object({ id: text, weight: z.number(), planned_pct: z.number(), actual_pct: z.number() }),
  ),
  milestones: z.array(
    z.object({
      id: text,
      baseline_day: day,
      forecast_day: day,
      actual_day: day.nullable(),
      status: z.enum(['achieved', 'slipping', 'on_track']),
    }),
  ),
});

const programmeSchema = z.object({
  provisional_programme: z.object({
    activities: z.array(
      z.object({
        id: text,
        wbs_code: text,
        work_package: text,
        name: text,
        name_ar: text,
        floor: text,
        trade: text,
        weight_pct: z.number(),
        planned_start_day: day,
        planned_finish_day: day,
        actual_start_day: day.nullable(),
        actual_finish_day: day.nullable(),
        progress_pct: z.number(),
        responsible_company: text,
        milestone: text.nullable(),
        predecessors: z.array(
          z.object({ activity: text, type: z.enum(['FS', 'SS', 'FF']), lag_days: day }),
        ),
      }),
    ),
  }),
});

const delaySchema = z.object({
  cause: z.enum(['weather', 'material', 'inspection', 'design', 'access']),
  hours: z.number().nullable(),
  blocker: text.nullable(),
  note: text,
  note_ar: text,
});

const dailySchema = z.object({
  provisional_daily_reports: z.object({
    site_hours: z.object({ start: text, end: text }),
    equipment: z.array(
      z.object({
        id: text,
        kind: text,
        name: text,
        name_ar: text,
        tag: text,
        owner_company: text,
        certificate_number: text,
        inspected_day: day,
        inspected_date: text,
        certificate_expiry_day: day,
        certificate_expiry_date: text,
        state: z.enum(['in_service', 'stood_down']),
      }),
    ),
    reports: z.array(
      z.object({
        id: text,
        number: text,
        day,
        date: text,
        status: z.enum(['submitted', 'returned', 'approved']),
        prepared_by: text,
        decided_by: text.nullable(),
        return_note: text.nullable(),
        return_note_ar: text.nullable(),
        sketch: z.enum(['slab', 'facade', 'masonry', 'services', 'ceiling', 'sandstorm']),
        safety_note: text,
        safety_note_ar: text,
        manpower: z.array(z.object({ company: text, trade: text, count: z.number() })),
        equipment: z.array(
          z.object({
            equipment: text,
            state: z.enum(['worked', 'stood_down']),
            hours: z.number(),
          }),
        ),
        work: z.array(z.object({ activity: text, floor: text, note: text, note_ar: text })),
        deliveries: z.array(z.object({ delivery: text.nullable(), note: text, note_ar: text })),
        visitors: z.array(
          z.object({
            company: text,
            role: text,
            role_ar: text,
            purpose: text,
            purpose_ar: text,
          }),
        ),
        delays: z.array(delaySchema),
      }),
    ),
  }),
});

const weatherEvent = z.enum(['rain', 'sandstorm', 'fog', 'thunderstorm']);
const weatherSchema = z.object({
  provisional_site_weather: z.object({
    manual_entries: z.array(
      z.object({ day, temperature_max_c: z.number(), wind_max_kmh: z.number(), reason: text }),
    ),
    observations: z.array(
      z.object({
        day,
        site_time: text,
        temperature_c: z.number(),
        humidity_pct: z.number(),
        wind_speed_kmh: z.number(),
        visibility_m: z.number(),
        events: z.array(weatherEvent),
      }),
    ),
  }),
});

const partiesSchema = z.object({
  companies: z.array(z.object({ id: text, name: text })),
  personas: z.array(z.object({ id: text, name: text })),
});

const operationsSchema = z.object({
  blockers: z.array(
    z.object({
      id: text,
      blocked_ref: text,
      blocked_company: text,
      blocking_company: text,
      raised_day: day,
      needed_by_day: day,
      status: z.enum(['open', 'resolved']),
    }),
  ),
});

const parseProject = (value: unknown) => projectSchema.parse(value);
const parseProgramme = (value: unknown) => programmeSchema.parse(value).provisional_programme;
const parseDaily = (value: unknown) => dailySchema.parse(value).provisional_daily_reports;
const parseWeather = (value: unknown) => weatherSchema.parse(value).provisional_site_weather;
const parseParties = (value: unknown) => partiesSchema.parse(value);
const parseOperations = (value: unknown) => operationsSchema.parse(value);

export type ProjectSeed = ReturnType<typeof parseProject>;
export type ActivitySeed = ReturnType<typeof parseProgramme>['activities'][number];
export type DailySeed = ReturnType<typeof parseDaily>;
export type Report = DailySeed['reports'][number];
export type Equipment = DailySeed['equipment'][number];
export type WeatherSeed = ReturnType<typeof parseWeather>;
export type Blocker = ReturnType<typeof parseOperations>['blockers'][number];

export function useSiteData() {
  const project = useSeed(projectSeed, parseProject);
  const programme = useSeed(programmeSeed, parseProgramme);
  const daily = useSeed(dailySeed, parseDaily);
  const weather = useSeed(weatherSeed, parseWeather);
  const parties = useSeed(partiesSeed, parseParties);
  const operations = useSeed(operationsSeed, parseOperations);
  return { project, programme, daily, weather, parties, blockers: operations.blockers };
}

export type SiteData = ReturnType<typeof useSiteData>;
