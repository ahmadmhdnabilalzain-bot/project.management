/**
 * A frozen report as a spreadsheet (M04-8b), asked for by real sessions and made by the export
 * job: who may take a copy, what it says of itself, and that it holds the sealed figures.
 */
import { randomUUID } from 'node:crypto';
import { type ExportJob, frozenReportsSchema } from '@pm/contracts';
import { addDays } from '@pm/progress';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { ORIGIN } from './support/auth-session-harness.js';
import { exportWorker } from './support/export-worker.js';
import {
  type CastKey,
  NODES,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { planTheWorld } from './support/walk-plan.js';

let world: PlanWorld;
let reportId: string;
const today = dubaiDateOf(new Date());
const worker = exportWorker((text, values) => world.fixture.adminPool.query(text, values));

const post = (who: CastKey, path: string, body: object) =>
  world.members[who].browser.request(
    'POST',
    `/api/v1/projects/${PROJECT}/${path}`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    body,
  );

const ask = (who: CastKey, body: object = {}) =>
  post(who, 'exports', {
    dataset: 'progress-report',
    format: 'xlsx',
    locale: 'en',
    filters: { reportId },
    ...body,
  });

/** The sheets of the finished file of `who`, each as rows of the text a person reads. */
async function exported(who: CastKey, body: object = {}): Promise<Map<string, string[][]>> {
  const response = await ask(who, body);
  expect(response.statusCode, response.body).toBe(202);
  const { id } = response.json<ExportJob>();
  await worker.run(world.database, id);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(worker.file(id).slice().buffer);
  return new Map(
    workbook.worksheets.map((sheet) => {
      const rows: string[][] = [];
      sheet.eachRow((row) => {
        rows.push(
          Array.from({ length: sheet.columnCount }, (_, index) => row.getCell(index + 1).text),
        );
      });
      return [sheet.name, rows];
    }),
  );
}

const cellsOf = (rows: readonly string[][] | undefined): string[] => (rows ?? []).flat();

beforeAll(async () => {
  world = await startPlanWorld();
  for (const node of [NODES.a1, NODES.a2]) {
    await world.run(
      `insert into wbs_progress_config
         (tenant_id, project_id, wbs_node_id, progress_method, responsible_org_id, created_by)
       values ($1, $2, $3, 'manual_percent', $4, $5)`,
      [TENANT, PROJECT, node, world.members.planner.organisationId, world.members.planner.userId],
    );
  }
  await planTheWorld(world, { start: addDays(today, -60), finish: addDays(today, 60) });
  await world.run(
    `update projects set plot_number = '613-123', permit_reference = 'BP-1' where id = $1`,
    [PROJECT],
  );
  const frozen = await post('planner', 'progress-reports', {
    profileKeys: ['dxb.dm.periodic_inspection'],
    periodStart: addDays(today, -13),
    dataDate: today,
  });
  expect(frozen.statusCode, frozen.body).toBe(201);
  reportId = frozenReportsSchema.parse(frozen.json()).data[0]?.id ?? '';
}, 180_000);

afterAll(async () => {
  await world.stop();
});

describe('a frozen report as a spreadsheet', () => {
  it('says it is not certified and not verified, in both languages', async () => {
    const [first] = (await exported('developer')).values();

    expect(cellsOf(first)).toEqual(
      expect.arrayContaining([
        'Not certified · غير معتمد',
        'Format not officially verified · الصيغة غير متحقق منها رسمياً',
      ]),
    );
  });

  it('holds the sealed work packages with their percentages, and what it cannot fill', async () => {
    const sheets = await exported('planner');
    const [first] = sheets.values();
    const rows = first ?? [];
    const header = rows.findIndex((row) => row[0] === 'Code');

    expect(header).toBeGreaterThan(0);
    expect(rows[header]?.slice(0, 6)).toEqual([
      'Code',
      'Work package',
      'Weight',
      'Planned',
      'Claimed',
      'Certified',
    ]);
    const body = rows.slice(header + 1);
    expect(body).toHaveLength(5);
    // A share is a number of the file, shown as a percentage by its format.
    expect(body.every((row) => /^(0(\.\d+)?|1)$/.test(row[5] ?? ''))).toBe(true);
    const notes = cellsOf(rows.slice(0, header)).join('\n');
    expect(notes).toContain('Plot number: 613-123');
    expect(notes).toContain('Permit reference: BP-1');
    const missing = notes.split('\n').find((line) => line.startsWith('Not in this report'));
    expect(missing).toContain('Registration reference');
    expect(missing).not.toContain('Plot number');
    expect(notes).toContain('Daily report');
    expect([...sheets.keys()]).toEqual(['Progress report', 'Weekly curve', 'Milestones']);
    expect(sheets.get('Weekly curve')?.length).toBeGreaterThan(1);
  });

  it('is Arabic for an Arabic reader', async () => {
    const [first] = (await exported('developer', { locale: 'ar' })).values();

    expect(cellsOf(first)).toContain('حزمة العمل');
  });

  it('is refused as a PDF, which would leave the banners to a template', async () => {
    const response = await ask('developer', { format: 'pdf' });

    expect(response.statusCode, response.body).toBe(422);
  });

  it.each([{}, { reportId: 'nonsense' }, { reportId: randomUUID(), other: 'x' }])(
    'refuses %j, which does not name one report',
    async (filters) => {
      expect((await ask('developer', { filters })).statusCode).toBe(422);
    },
  );

  it('is not found for a contractor who is not the main contractor', async () => {
    const response = await ask('otherPlanner');

    expect(response.statusCode, response.body).toBe(404);
  });

  it('makes no file for a report that does not exist', async () => {
    const response = await ask('developer', { filters: { reportId: randomUUID() } });
    const { id } = response.json<ExportJob>();

    await expect(worker.run(world.database, id)).rejects.toThrow('HANDLER_NON_RETRYABLE');

    const rows = await world.run(
      `select status, object_key from document_export_jobs where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'failed', object_key: null }]);
  });

  it('is forbidden to a role that does not read reports', async () => {
    await world.run(
      `update project_member_roles r set role_key = 'subcontractor_pm'
         from project_members m
        where m.id = r.project_member_id and m.participant_id = $1`,
      [world.members.consultantLead.participantId],
    );

    const response = await ask('consultantLead');

    expect(response.statusCode, response.body).toBe(403);
  });
});
