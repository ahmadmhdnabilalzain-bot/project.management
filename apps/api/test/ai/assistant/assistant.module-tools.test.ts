/**
 * What each module's tool asks its service for and what it passes on: the caller is the person
 * asking, the project is the open one, and no field beyond the listed ones leaves the module.
 */
import { describe, expect, it, vi } from 'vitest';
import { blockerListTool } from '../../../src/modules/blockers/blocker.assistant-tool.js';
import { rfiListTool } from '../../../src/modules/document-control/rfis/rfi.assistant-tool.js';
import { submittalListTool } from '../../../src/modules/document-control/submittals/submittal.assistant-tool.js';
import { inspectionListTool } from '../../../src/modules/quality/inspections/inspection.assistant-tool.js';
import type { AssistantTool } from '../../../src/platform/assistant-tools/tool.js';
import type { z } from 'zod';
import { context } from './support.js';

const ASKER = context();
const { tenantId, userId, orgId, projectId, scope } = ASKER;
const caller = { tenantId, userId, orgId };
const NEXT = { at: '2027-01-01T00:00:00Z', id: 'x' };

const database = {
  withScope: vi.fn((_scope: unknown, work: (tx: never) => Promise<unknown>) => work('tx' as never)),
};

describe('the register tools', () => {
  it('lists requests for information with the asker’s filters and rights', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'r1',
          ref: 'RFI-001',
          subject: 'Marble joint',
          state: 'open',
          dueOn: '2027-01-08',
          addressedOrgName: 'Consultant',
          ownerOrgName: 'Builder',
          question: 'never passed on',
        },
      ],
      next: NEXT,
    });

    const reading = await rfiListTool({ list }).read(ASKER, { overdue: true, waitingOnMe: true });

    expect(list).toHaveBeenCalledWith(caller, projectId, expect.anything(), {
      limit: 25,
      'filter[overdue]': 'true',
      'filter[waitingOn]': 'me',
    });
    expect(reading.more).toBe(true);
    expect(reading.records[0]).toMatchObject({
      recordType: 'rfi',
      ref: 'RFI-001',
      path: `/projects/${projectId}/document-control/rfis/r1`,
      dataClass: 'S1',
    });
    expect(JSON.stringify(reading)).not.toContain('never passed on');
  });

  it('lists submittals, and calls one without a number a draft', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 's1',
          ref: null,
          titleEn: null,
          titleAr: 'رخام',
          state: 'draft',
          reviewDueOn: null,
          resubmissionDueOn: null,
        },
      ],
      next: null,
    });

    const reading = await submittalListTool({ list }).read(ASKER, {
      search: 'marble',
      reviewLate: true,
    });

    expect(list).toHaveBeenCalledWith(caller, projectId, expect.anything(), {
      limit: 25,
      q: 'marble',
      'filter[review]': 'late',
    });
    expect(reading.more).toBe(false);
    expect(reading.records[0]).toMatchObject({ ref: 'Draft', title: 'رخام', facts: [] });
  });

  it('lists blockers inside the asker’s scope, without the cost flag', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'b1',
          ref: 'BLK-001',
          titleEn: 'Ceiling',
          titleAr: null,
          status: 'open',
          neededBy: '2027-01-04',
          expectedClearDate: null,
          hasCost: true,
        },
      ],
      next: null,
    });

    const reading = await blockerListTool({ list }, database as never).read(ASKER, { late: true });

    expect(database.withScope).toHaveBeenCalledWith(scope, expect.any(Function));
    expect(list).toHaveBeenCalledWith(
      'tx',
      { principal: ASKER.principal, projectId },
      { limit: 25, role: undefined, late: true },
    );
    expect(JSON.stringify(reading)).not.toContain('hasCost');
  });

  it('lists inspections, which have no page to link to yet', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [{ id: 'i1', ref: 'WIR-001', status: 'submitted', scheduledFor: null }],
      next: null,
    });

    const reading = await inspectionListTool({ list }, database as never).read(ASKER, {
      status: 'submitted',
    });

    expect(list).toHaveBeenCalledWith(
      'tx',
      { principal: ASKER.principal, projectId },
      { status: 'submitted' },
      25,
    );
    expect(reading.records[0]).toMatchObject({ recordType: 'wir', ref: 'WIR-001' });
    expect(reading.records[0]?.path).toBeUndefined();
  });
});

/** One value that narrows, for every filter a tool can have. */
const NARROWING: Record<string, Record<string, unknown>> = {
  list_blockers: { role: 'blocked', late: true },
  list_rfis: { overdue: true, waitingOnMe: true },
  list_submittals: { kind: 'mas', waitingOnMe: true, reviewLate: true, search: 'marble' },
  list_inspections: { status: 'approved' },
};

const empty = () => vi.fn().mockResolvedValue({ items: [], next: null });
const TOOLS: readonly AssistantTool[] = [
  blockerListTool({ list: empty() }, database as never),
  rfiListTool({ list: empty() }),
  submittalListTool({ list: empty() }),
  inspectionListTool({ list: empty() }, database as never),
];

const scopeFor = async (tool: AssistantTool, args: object) =>
  (await tool.read(ASKER, tool.argsSchema.parse(args))).scope;

describe.each(TOOLS)('what $name says it looked at (L-078)', (tool) => {
  const filters = Object.keys((tool.argsSchema as unknown as z.ZodObject).shape);

  it('has words for every filter the tool takes', () => {
    expect(Object.keys(NARROWING[tool.name] ?? {})).toEqual(filters);
  });

  it.each(filters)('names the filter %s in both languages', async (filter) => {
    const all = await scopeFor(tool, {});

    const narrowed = await scopeFor(tool, { [filter]: NARROWING[tool.name]?.[filter] });

    expect(narrowed.en).toMatch(new RegExp(`^${all.en} \\(.+\\)$`));
    expect(narrowed.ar).toMatch(new RegExp(`^${all.ar} \\(.+\\)$`));
  });
});

describe('the words of a narrowed reading', () => {
  it('names all filters used, and never repeats what the model searched for', async () => {
    const [, , submittals] = TOOLS;
    if (!submittals) throw new Error('No submittal tool.');

    const scope = await scopeFor(submittals, { waitingOnMe: true, search: 'call 0501234567' });

    expect(scope.en).toBe(
      'submittals (waiting for your company, found by a search of the reference or title)',
    );
    expect(scope.ar).not.toContain('0501234567');
  });

  it.each([
    ['list_blockers', { role: 'all', late: false }],
    ['list_rfis', { overdue: false, waitingOnMe: false }],
  ])('names nothing for values that narrow nothing (%s)', async (name, args) => {
    const tool = TOOLS.find((one) => one.name === name);
    if (!tool) throw new Error(`No tool ${name}.`);

    expect(await scopeFor(tool, args)).toEqual(await scopeFor(tool, {}));
  });
});
