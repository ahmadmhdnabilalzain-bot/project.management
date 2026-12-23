/**
 * One truth across the areas: a record that two areas hold has the same facts in both. What still
 * contradicts is written down in KNOWN, so that a new contradiction fails here, and so does a
 * repaired one until its line is taken out.
 */
import project from 'demo-seed:01-project.yaml';
import register from 'demo-seed:03-documents-submittals-rfis.yaml';
import money from 'demo-seed:05-money-and-permits.yaml';
import approvals from 'demo-seed:08-provisional-approvals.yaml';
import programme from 'demo-seed:16-provisional-programme.yaml';
import handover from 'demo-seed:18-provisional-handover.yaml';
import reports from 'demo-seed:29-provisional-daily-reports.yaml';
import systems from 'demo-seed:31-provisional-systems.yaml';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import authorityApprovals from './authority/data/approvals.yaml';
import authorityInspections from './authority/data/inspections.yaml';
import { parseApprovals } from './authority/model';
import { requiredFor } from './authority/rules';
import materials from './materials/data/materials.yaml';
import { statusOf } from './materials/rules';
import { resolveSeed } from './seed';
import workforce from './people/data/summary.json';

const day = z.number().nullable();
const text = z.string();

const submittals = z
  .object({
    submittals: z.array(
      z.object({
        number: text,
        title: text,
        status: text,
        review_code: text.nullable(),
        revision: z.number(),
        submitted_day: day,
      }),
    ),
  })
  .parse(register).submittals;

const inRegister = new Map(submittals.map((row) => [row.number, row]));

function systemsAgainstRegister(): string[] {
  const rows = z
    .object({
      provisional_systems: z.array(
        z.object({
          submissions: z.array(
            z.object({
              number: text,
              title: text,
              revisions: z.array(
                z.object({
                  revision: z.number(),
                  status: text,
                  review_code: text.nullable(),
                  submitted_day: day,
                }),
              ),
            }),
          ),
        }),
      ),
    })
    .parse(systems).provisional_systems;
  return rows
    .flatMap((system) => system.submissions)
    .flatMap((submission) => {
      const known = inRegister.get(submission.number);
      const latest = submission.revisions.at(-1);
      if (!known || !latest) return [`systems: ${submission.number} is not in the register`];
      const same =
        known.title === submission.title &&
        known.status === latest.status &&
        known.review_code === latest.review_code &&
        known.revision === latest.revision &&
        known.submitted_day === latest.submitted_day;
      return same ? [] : [`systems: ${submission.number} differs from the register`];
    });
}

const authority = z
  .object({
    approvals: z.array(
      z.object({
        title: text,
        reference: text.nullable(),
        submitted_day: day,
        decided_day: day,
        valid_until_day: day,
      }),
    ),
  })
  .parse(authorityApprovals).approvals;

/** The permits of the calendar and the chat are entries of the authority register. */
function permitsAgainstAuthority(): string[] {
  const permits = z
    .object({ permits: z.array(z.object({ id: text, number: text, expiry_day: day })) })
    .parse(money).permits;
  // The register numbers its entries in order, so the title is checked with the number.
  const titles: Readonly<Record<string, string>> = {
    'prm-001': 'Building permit with demarcation certificate',
    'prm-002': 'Utility building NOC (electricity and water)',
  };
  return permits
    .filter((permit) => permit.id in titles)
    .flatMap((permit) => {
      const entry = authority.find((row) => row.reference === permit.number);
      if (!entry || entry.title !== titles[permit.id])
        return [`permits: ${permit.number} is not that permit in the authority register`];
      return entry.valid_until_day !== null && entry.valid_until_day !== permit.expiry_day
        ? [`permits: ${permit.number} expires on two different days`]
        : [];
    });
}

function approvalsAgainstAuthority(): string[] {
  const { approvals: rows, authority_inspections: visits } = z
    .object({
      provisional_approvals: z.object({
        approvals: z.array(z.object({ title: text, submitted_day: day, decided_day: day })),
        authority_inspections: z.array(
          z.object({ id: text, inspected_day: day, outcome: z.enum(['pass', 'fail']) }),
        ),
      }),
    })
    .parse(approvals).provisional_approvals;
  const inspections = z
    .object({ inspections: z.array(z.object({ inspected_day: day, result: text })) })
    .parse(authorityInspections).inspections;
  const dates = rows.flatMap((row) => {
    const entry = authority.find((candidate) => candidate.title === row.title);
    if (!entry) return [];
    return entry.submitted_day === row.submitted_day && entry.decided_day === row.decided_day
      ? []
      : [`authority: "${row.title}" has two sets of dates`];
  });
  const results = visits.flatMap((visit) => {
    const result = visit.outcome === 'pass' ? 'passed' : 'failed';
    return inspections.some((i) => i.inspected_day === visit.inspected_day && i.result === result)
      ? []
      : [`authority: inspection ${visit.id} has no matching visit`];
  });
  return [...dates, ...results];
}

function progressAgainstProgramme(): string[] {
  const { project: facts, work_packages: packages } = z
    .object({
      project: z.object({ progress_pct: z.number() }),
      work_packages: z.array(z.object({ id: text, weight: z.number() })),
    })
    .parse(project);
  const activities = z
    .object({
      provisional_programme: z.object({
        activities: z.array(
          z.object({ work_package: text, weight_pct: z.number(), progress_pct: z.number() }),
        ),
      }),
    })
    .parse(programme).provisional_programme.activities;
  const weight = new Map(packages.map((p) => [p.id, p.weight]));
  let all = 0;
  let done = 0;
  for (const activity of activities) {
    const share = (weight.get(activity.work_package) ?? 0) * activity.weight_pct;
    all += share;
    done += share * activity.progress_pct;
  }
  return Math.abs(done / all - facts.progress_pct) < 0.1
    ? []
    : ['site: the programme and the project give two percentages complete'];
}

function peopleOnSite(): string[] {
  const rows = z
    .object({
      provisional_daily_reports: z.object({
        reports: z.array(
          z.object({ day: z.number(), manpower: z.array(z.object({ count: z.number() })) }),
        ),
      }),
    })
    .parse(reports).provisional_daily_reports.reports;
  const latest = [...rows].sort((a, b) => b.day - a.day)[0];
  const reported = latest?.manpower.reduce((sum, line) => sum + line.count, 0) ?? 0;
  const { deployed } = z.object({ deployed: z.number() }).parse(workforce);
  // A report may show fewer than are deployed, never less than half on a working day.
  return reported * 2 >= deployed
    ? []
    : [
        `people and site: ${String(deployed)} deployed, the last daily report has ${String(reported)}`,
      ];
}

function materialSubmittals(): string[] {
  const ids = new Set(
    z
      .object({ submittals: z.array(z.object({ id: text })) })
      .parse(register)
      .submittals.map((row) => row.id),
  );
  return z
    .object({ materials: z.array(z.object({ id: text, submittal: text.nullish() })) })
    .parse(materials)
    .materials.filter((m) => m.submittal && !ids.has(m.submittal))
    .map((m) => `materials: ${m.id} names a submittal that the register lacks`);
}

/**
 * A submittal that materials and systems both show names one maker, and one that still waits
 * reads as approved in neither.
 */
function materialsAgainstSystems(): string[] {
  const { submittals: rows } = z
    .object({
      submittals: z.array(
        z.object({ id: text, number: text, status: text, review_code: text.nullable() }),
      ),
    })
    .parse(register);
  const offered = new Map(
    z
      .object({
        provisional_systems: z.array(
          z.object({
            submissions: z.array(
              z.object({ number: text, revisions: z.array(z.object({ maker: text })) }),
            ),
          }),
        ),
      })
      .parse(systems)
      .provisional_systems.flatMap((system) => system.submissions)
      .map((submission) => [submission.number, submission.revisions.at(-1)?.maker]),
  );
  return z
    .object({ materials: z.array(z.object({ id: text, maker: text, submittal: text.nullish() })) })
    .parse(materials)
    .materials.flatMap((material) => {
      const row = rows.find((candidate) => candidate.id === material.submittal);
      if (!row) return [];
      const faults: string[] = [];
      const maker = offered.get(row.number);
      if (maker && maker !== material.maker)
        faults.push(`materials: ${material.id} and systems name two makers for ${row.number}`);
      const status = statusOf(row as Parameters<typeof statusOf>[0]);
      if (row.status === 'developer_approval' && status !== 'in_review')
        faults.push(`materials: ${row.number} waits for the developer and reads ${status}`);
      return faults;
    });
}

/** The handover meter counts the authority requirements the authority page lists. */
function handoverAgainstAuthority(): string[] {
  const { authority: meter } = z
    .object({
      provisional_handover: z.object({
        meter_inputs: z.object({
          authority: z.object({ counted: z.number(), met: z.number() }),
        }),
        expected_meter: z.object({ readiness_bp: z.number() }),
      }),
    })
    .parse(handover).provisional_handover.meter_inputs;
  const all = parseApprovals(
    resolveSeed(authorityApprovals, '2026-12-23', (each) => each),
  ).approvals;
  const needed = [...requiredFor('apv-045', all), ...all.filter((each) => each.id === 'apv-045')];
  const met = needed.filter((each) => each.status === 'obtained').length;
  const faults =
    meter.counted === needed.length && meter.met === met
      ? []
      : ['handover: the authority requirements are counted differently on the two pages'];
  const { progress_pct: progress } = z
    .object({ progress_pct: z.number() })
    .parse((project as { project: unknown }).project);
  const readiness = (handover as Ready).provisional_handover.expected_meter.readiness_bp / 100;
  if (readiness > progress - 5) faults.push('handover: readiness is not clearly below progress');
  return faults;
}

interface Ready {
  provisional_handover: { expected_meter: { readiness_bp: number } };
}

const KNOWN: readonly string[] = [];

describe('the areas tell one story', () => {
  it('has_no_contradiction_that_is_not_written_down', () => {
    expect([
      ...systemsAgainstRegister(),
      ...permitsAgainstAuthority(),
      ...approvalsAgainstAuthority(),
      ...progressAgainstProgramme(),
      ...peopleOnSite(),
      ...materialSubmittals(),
      ...materialsAgainstSystems(),
      ...handoverAgainstAuthority(),
    ]).toEqual(KNOWN);
  });
});
