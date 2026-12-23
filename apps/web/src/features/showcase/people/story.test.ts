/** The people of the demo tell one story: over all of them, not a sample. */
import { describe, expect, it } from 'vitest';
import flags from './data/company-flags.json';
import first from './data/register-gc-ironbark.json';
import second from './data/register-mep-palmcool.json';
import summary from './data/summary.json';
import { attendanceOn, documentState, expiryBoard, isBlockedAtGate, type Worker } from './model';

const workers: readonly (Worker & { readonly id: string })[] = [
  ...first.workers,
  ...second.workers,
];
const requests = [...first.proRequests, ...second.proRequests];
const wrong = (ok: (worker: (typeof workers)[number]) => boolean) =>
  workers.filter((worker) => !ok(worker)).map((worker) => worker.id);

describe('the gate', () => {
  it('stops_today_exactly_the_people_with_a_lapsed_gate_paper', () => {
    expect(workers).toHaveLength(180);
    expect(wrong((w) => (w.attendance.at(-1) === 'X') === isBlockedAtGate(w.documents))).toEqual(
      [],
    );
  });

  it('never_stopped_anyone_whose_gate_papers_are_all_in_date', () => {
    expect(wrong((w) => isBlockedAtGate(w.documents) || !w.attendance.includes('X'))).toEqual([]);
  });

  it('gives_the_counts_the_same_number_as_the_registers', () => {
    const counted = summary.groups.reduce((sum, group) => sum + group.blockedAtGate, 0);
    expect(counted).toBe(attendanceOn(workers, 0).blocked);
    expect(counted).toBe(workers.filter((w) => isBlockedAtGate(w.documents)).length);
  });
});

describe('a_worker_s_papers', () => {
  it('run_on_one_cycle_for_visa_identity_labour_card_and_medical', () => {
    expect(
      wrong(
        ({ documents: d }) => new Set([d['visa'], d['eid'], d['permit'], d['medical']]).size === 1,
      ),
    ).toEqual([]);
  });

  it('insure_for_a_year_at_most_and_keep_the_passport_six_months_past_the_visa', () => {
    expect(wrong(({ documents: d }) => (d['insurance'] ?? 0) <= 365)).toEqual([]);
    expect(wrong(({ documents: d }) => (d['passport'] ?? 0) >= (d['visa'] ?? 0) + 183)).toEqual([]);
  });

  it('list_the_access_card_once_with_the_visa', () => {
    const kinds = expiryBoard(workers).flatMap((band) => band.items.map((item) => item.kind));
    expect(kinds).not.toContain('access');
  });
});

describe('the_renewals', () => {
  it('are_for_a_paper_that_is_running_out_or_has', () => {
    for (const request of requests.filter((r) => r.status !== 'completed')) {
      const day = workers.find((w) => w.id === request.worker)?.documents[request.document];
      expect(day === undefined ? 'missing' : documentState(day), request.id).not.toBe('valid');
    }
  });

  it('show_the_new_date_once_completed', () => {
    const done = requests.filter((r) => r.status === 'completed');
    expect(done.length).toBeGreaterThan(0);
    for (const request of done) {
      const day = workers.find((w) => w.id === request.worker)?.documents[request.document];
      expect(day).toBe((request as { new_day?: number }).new_day);
      expect(day).toBeGreaterThan(365);
    }
  });
});

describe('company_papers', () => {
  it('give_a_tax_registration_no_expiry', () => {
    const tax = flags.filter((flag) => flag.type === 'O-VAT');
    expect(tax.filter((flag) => 'day' in flag || !('number' in flag))).toEqual([]);
  });

  it('keep_the_developer_s_licence_in_date_and_one_contractor_s_lapsed', () => {
    const licence = (id: string) =>
      flags.find((flag) => flag.type === 'O-TRADE' && flag.companyId === id)?.day ?? 0;
    expect(licence('dev-cedar-plateau')).toBeGreaterThan(30);
    expect(licence('mep-palmcool')).toBeLessThan(0);
  });

  it('staff_the_switchgear_company_with_electrical_trades', () => {
    const trades = first.workers
      .filter((w) => w.companyId === 'dom-amberfield-boards')
      .map((w) => w.trade);
    expect(trades.length).toBeGreaterThan(5);
    expect(trades.filter((trade) => !/electric/i.test(trade))).toEqual([]);
  });
});
