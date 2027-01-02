/** A priced draft under the main contract, and the decisions on its review, for the API tests. */
import type { BoqBillDetail } from '@pm/contracts';
import { BILLS, type BoqApp } from './boq-app.js';
import type { Person } from './seats.js';

/** `world` is asked at each call: the application starts after the test file is read. */
export function reviewFlow(world: () => { boq: BoqApp; contractId: string }, rate: number) {
  async function draftBill() {
    const { id } = (
      await world().boq.ok(world().boq.who.commercial, 'POST', BILLS, {
        body: { title: 'Substructure', contractId: world().contractId },
      })
    ).json<BoqBillDetail>();
    const bill = `${BILLS}/${id}`;
    const item = await world().boq.addItem(world().boq.who.commercial, id);
    await world().boq.ok(world().boq.who.commercial, 'PUT', `${bill}/items/${item.id}/price`, {
      body: { currency: 'AED', rateMinor: rate },
    });
    return { id, bill, item };
  }

  const detail = async (person: Person, bill: string) =>
    (await world().boq.ok(person, 'GET', bill)).json<BoqBillDetail>();

  /** The open step of the bill's approval, as the database holds it. */
  async function openStep(billId: string) {
    const { rows } = await world().boq.run(
      `select s.id, s.step_key as key, s.row_version as version
       from grt_workflow_step s
       join grt_workflow_instance i on i.id = s.instance_id
      where i.record_id = $1 and s.status = 'open'`,
      [billId],
    );
    return rows[0] as { id: string; key: string; version: number } | undefined;
  }

  async function decide(person: Person, billId: string, outcome: string) {
    const step = await openStep(billId);
    if (step === undefined) throw new Error('No open step.');
    return world().boq.call(person, 'POST', world().boq.decisionsUrl(step.id), {
      version: step.version,
      body: { outcome, ...(outcome === 'approved' ? {} : { comment: 'Check the quantities.' }) },
    });
  }

  return { draftBill, detail, openStep, decide };
}
