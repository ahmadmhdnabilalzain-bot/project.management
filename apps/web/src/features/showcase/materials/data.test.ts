/** The records of the area agree with each other and with the submittals of file 03. */
import documents from 'demo-seed:03-documents-submittals-rfis.yaml';
import operations from 'demo-seed:04-operations.yaml';
import quality from 'demo-seed:22-provisional-quality.yaml';
import { describe, expect, it } from 'vitest';
import { resolveSeed, uaeToday } from '../seed';
import deliveriesFile from './data/deliveries.yaml';
import materialsFile from './data/materials.yaml';
import { deliveriesFileSchema, materialsFileSchema, submittalsFileSchema } from './model';
import { isApproved, receivedOf, statusOf, delayDays } from './rules';

const read = <T>(data: unknown, parse: (value: unknown) => T): T =>
  parse(resolveSeed(data, uaeToday(), String));

const { materials, checks } = read(materialsFile, (v) => materialsFileSchema.parse(v));
const { deliveries, stock, long_lead } = read(deliveriesFile, (v) => deliveriesFileSchema.parse(v));
const submittals = new Map(
  read(documents, (v) => submittalsFileSchema.parse(v)).submittals.map((s) => [s.id, s]),
);
const byId = new Map(materials.map((m) => [m.id, m]));
const submittalOf = (materialId: string) => {
  const id = byId.get(materialId)?.submittal;
  return id ? submittals.get(id) : undefined;
};

describe('the material records', () => {
  it('name only submittals that file 03 holds', () => {
    const missing = materials.filter((m) => m.submittal && !submittals.has(m.submittal));

    expect(missing).toEqual([]);
  });

  it('order, stock and check only what has code A or B', () => {
    const used = [...deliveries, ...stock, ...checks].map((r) => r.material);
    const unapproved = used.filter((id) => !isApproved({ status: statusOf(submittalOf(id)) }));

    expect(unapproved).toEqual([]);
  });

  it('receive nothing before the material was approved', () => {
    const early = deliveries.filter((d) => {
      const record = submittalOf(d.material);
      const decided = record?.answered_date;
      return d.received_day !== null && decided !== undefined && d.due_date < decided;
    });

    expect(early).toEqual([]);
  });

  it('say received exactly when a quantity was received', () => {
    const wrong = deliveries.filter(
      (d) => (d.received_day === null) !== (d.delivered_qty === null),
    );

    expect(wrong).toEqual([]);
  });

  it('hold no more in stock than was received', () => {
    const over = stock.filter((line) => line.on_hand > receivedOf(line.material, deliveries));
    const lines = stock.map((line) => line.material);

    expect(over).toEqual([]);
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('link an inspection only where the quality area holds it', () => {
    const held = new Set(
      JSON.stringify([operations, quality])
        .match(/"mir-\d+"/g)
        ?.map((id) => id.slice(1, -1)),
    );
    const missing = deliveries.filter(
      (d) => d.inspection_record !== null && !held.has(d.inspection_record),
    );

    expect(missing).toEqual([]);
  });

  it('write in Arabic everything that is written in English', () => {
    const missing = [
      ...materials.filter((m) => (m.note === null) !== (m.note_ar === null)),
      ...deliveries.filter((d) => (d.remark === null) !== (d.remark_ar === null)),
    ];

    expect(missing).toEqual([]);
  });

  it('mark no long-lead order as placed while its sample is not approved', () => {
    const chillers = long_lead.find((item) => item.id === 'll-03');

    expect(chillers?.stages[0]?.done).toBe(false);
  });

  it('have ordered the windows whose system is approved and largely installed', () => {
    const windows = long_lead.find((item) => item.id === 'll-05');

    expect(submittalOf('mat-032')?.review_code).toBe('A');
    expect(windows?.stages.map((stage) => stage.done)).toEqual([true, true, true, false]);
    expect(delayDays(windows ?? { stages: [], needed_day: 0 })).toBe(0);
  });

  it('need the lifts on site on the day their submittal says', () => {
    const lifts = long_lead.find((item) => item.id === 'll-01');

    // `required_on_site_day` of sub-116 in file 31, the lifts' submittal.
    expect(lifts?.needed_day).toBe(38);
  });
});
